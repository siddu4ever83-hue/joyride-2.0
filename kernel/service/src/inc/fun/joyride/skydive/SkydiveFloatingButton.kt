package inc.`fun`.joyride.skydive

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
import android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
import android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
import android.view.WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import inc.`fun`.joyride.R
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * The floating Joyride logo. Blue while the mic is on and grey while it is off. A tap switches
 * between the two, a long press talks at once without the name, and dragging moves it. Main thread only.
 */
internal class SkydiveFloatingButton(
    private val ax: SkydiveWindows,
    private val onTap: () -> Unit,
    private val onHold: () -> Unit,
) {
    enum class Mode { OFF, READY, HEARING, WORKING }

    private val wm = ax.getSystemService(WindowManager::class.java)!!
    private val saved = ax.getSharedPreferences("floating_button", Context.MODE_PRIVATE)
    private val size = dp(60)
    private val disc = GradientDrawable().apply { cornerRadius = dp(15).toFloat() }
    private var button: Logo? = null
    private val params = WindowManager.LayoutParams(
        size, size, TYPE_ACCESSIBILITY_OVERLAY, FLAG_NOT_FOCUSABLE or FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT,
    ).apply {
        gravity = Gravity.TOP or Gravity.START
        val screen = wm.maximumWindowMetrics.bounds
        x = saved.getInt("x", dp(8))
        y = saved.getInt("y", (screen.height() * 0.68f).roundToInt())
        keepOnScreen(this)
    }

    private fun dp(value: Int) = (value * ax.resources.displayMetrics.density).roundToInt()

    private fun keepOnScreen(at: WindowManager.LayoutParams) {
        val screen = wm.maximumWindowMetrics.bounds
        at.x = at.x.coerceIn(0, maxOf(0, screen.width() - size))
        at.y = at.y.coerceIn(dp(32), maxOf(dp(32), screen.height() - size - dp(48)))
    }

    fun show(mode: Mode) {
        val off = mode == Mode.OFF
        disc.setColor(if (off) 0xff74777c.toInt() else 0xff1a73e8.toInt())
        disc.setStroke(dp(2), if (off) 0xff9a9da2.toInt() else 0xff7cc4ff.toInt())
        // Joyride's own taps must pass through while it works in an app.
        params.flags = FLAG_NOT_FOCUSABLE or FLAG_LAYOUT_IN_SCREEN or (if (mode == Mode.WORKING) FLAG_NOT_TOUCHABLE else 0)
        keepOnScreen(params)
        val view = button ?: Logo().also { created ->
            if (runCatching { wm.addView(created, params) }.isFailure) return
            button = created
        }
        view.logo.alpha = if (off) 0.55f else 1f
        view.state.text = if (off) "ఆఫ్" else "ఆన్"
        view.contentDescription = if (off) "Joyride మైక్ ఆఫ్" else "Joyride మైక్ ఆన్"
        view.inner.animate().scaleX(if (mode == Mode.HEARING) 1f else 0.88f)
            .scaleY(if (mode == Mode.HEARING) 1f else 0.88f).setDuration(160).start()
        runCatching { wm.updateViewLayout(view, params) }
    }

    fun hide() {
        val view = button ?: return
        button = null
        view.cancelHold()
        if (view.parent != null) runCatching { wm.removeViewImmediate(view) }
    }

    private inner class Logo : FrameLayout(ax) {
        val logo = ImageView(context).apply { setImageResource(R.drawable.cursor) }
        val state = TextView(context).apply {
            textSize = 11f
            includeFontPadding = false
            setTextColor(Color.WHITE)
        }
        val inner = FrameLayout(context).apply {
            background = disc
            setPadding(dp(4), dp(5), dp(4), dp(2))
            addView(logo, LayoutParams(dp(30), dp(30), Gravity.TOP or Gravity.CENTER_HORIZONTAL))
            addView(state, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        }
        private val slop = ViewConfiguration.get(context).scaledTouchSlop
        private var downX = 0f
        private var downY = 0f
        private var startX = 0
        private var startY = 0
        private var moved = false
        private var held = false
        private val hold = Runnable {
            held = true
            onHold()
        }

        init {
            isClickable = true
            addView(inner, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }

        fun cancelHold() { removeCallbacks(hold) }

        override fun performClick(): Boolean {
            super.performClick()
            onTap()
            return true
        }

        override fun onTouchEvent(event: MotionEvent): Boolean {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX
                    downY = event.rawY
                    startX = params.x
                    startY = params.y
                    moved = false
                    held = false
                    postDelayed(hold, 650L)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (!moved && !held && (abs(dx) > slop || abs(dy) > slop)) {
                        moved = true
                        cancelHold()
                    }
                    if (moved) {
                        params.x = startX + dx.roundToInt()
                        params.y = startY + dy.roundToInt()
                        keepOnScreen(params)
                        runCatching { wm.updateViewLayout(this, params) }
                    }
                }
                MotionEvent.ACTION_UP -> {
                    cancelHold()
                    if (moved) saved.edit().putInt("x", params.x).putInt("y", params.y).apply()
                    else if (!held) performClick()
                }
                MotionEvent.ACTION_CANCEL -> cancelHold()
            }
            return true
        }
    }
}
