package inc.`fun`.joyride.skydive

import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
import android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
import android.view.WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
import android.widget.TextView
import kotlin.math.roundToInt

/** Tap-to-talk button shown while music or video plays and the mic stays off. Use from the main thread only. */
internal class SkydiveTalkButton(private val ax: SkydiveWindows, private val onTap: () -> Unit) {
    private val wm = ax.getSystemService(WindowManager::class.java)!!
    private var button: TextView? = null
    val isShowing get() = button != null

    private fun dp(value: Int) = (value * ax.resources.displayMetrics.density).roundToInt()

    fun show() {
        if (button != null) return
        val view = TextView(ax).apply {
            text = "🎤 మాట్లాడు"
            textSize = 16f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            minHeight = dp(48)
            setPadding(dp(18), dp(8), dp(18), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(0xf21a73e8.toInt())
            }
            setOnClickListener { onTap() }
        }
        val bottom = wm.maximumWindowMetrics.windowInsets
            .getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom
        val params = WindowManager.LayoutParams(
            WRAP_CONTENT, WRAP_CONTENT, TYPE_ACCESSIBILITY_OVERLAY,
            FLAG_NOT_FOCUSABLE or FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = bottom + dp(72)
        }
        if (runCatching { wm.addView(view, params) }.isSuccess) button = view
    }

    fun hide() {
        val view = button ?: return
        button = null
        if (view.parent != null) runCatching { wm.removeViewImmediate(view) }
    }
}
