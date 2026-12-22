package inc.`fun`.joyride.skydive

import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
import android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
import android.view.WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
import android.widget.TextView
import kotlin.math.roundToInt

/** Small tap-to-talk button, for when calling the name does not work. Use from the main thread only. */
internal class SkydiveTalkButton(private val ax: SkydiveWindows, private val onTap: () -> Unit) {
    private val wm = ax.getSystemService(WindowManager::class.java)!!
    private var button: TextView? = null
    val isShowing get() = button != null

    private fun dp(value: Int) = (value * ax.resources.displayMetrics.density).roundToInt()

    fun show() {
        if (button != null) return
        val view = TextView(ax).apply {
            text = "🎤"
            contentDescription = "మాట్లాడు"
            textSize = 18f
            alpha = 0.8f
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(0xf21a73e8.toInt())
            }
            setOnClickListener { onTap() }
        }
        val bottom = wm.maximumWindowMetrics.windowInsets
            .getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom
        val params = WindowManager.LayoutParams(
            dp(48), dp(48), TYPE_ACCESSIBILITY_OVERLAY,
            FLAG_NOT_FOCUSABLE or FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.START
            x = dp(12)
            y = bottom + dp(96)
        }
        if (runCatching { wm.addView(view, params) }.isSuccess) button = view
    }

    fun hide() {
        val view = button ?: return
        button = null
        if (view.parent != null) runCatching { wm.removeViewImmediate(view) }
    }
}
