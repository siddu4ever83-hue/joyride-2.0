package inc.`fun`.joyride.skydive

import android.content.Context
import android.content.pm.PackageManager
import java.util.concurrent.ConcurrentHashMap

/** Payment, UPI, banking and investing apps. Joyride never reads, listens or acts while one is on screen. */
internal object FinanceApps {
    private val packages = setOf(
        "com.phonepe.app", "com.phonepe.app.business", "com.google.android.apps.nbu.paisa.user",
        "com.google.android.apps.nbu.paisa.merchant", "com.google.android.apps.walletnfcrel", "com.samsung.android.spay",
        "com.samsung.android.spaymini", "net.one97.paytm", "com.paytm.business", "in.org.npci.upiapp",
        "com.dreamplug.androidapp", "com.mobikwik_new", "com.freecharge.android", "com.naviapp", "money.super.payments",
        "com.epifi.paisa", "money.jupiter", "indwin.c3.shareapp", "com.enstage.wibmo.hdfc", "com.snapwork.hdfc",
        "com.sbi.lotusintouch", "com.sbi.SBIFreedomPlus", "com.sbi.upi", "com.csam.icici.bank.imobile", "com.axis.mobile",
        "com.msf.kbank.mobile", "com.fss.indus", "com.infrasoft.uboi", "com.Version1",
        "com.zerodha.kite3", "com.zerodha.coin", "com.nextbillion.groww", "in.upstox.app", "com.msf.angelmobile",
        "in.indwealth", "com.paypal.android.p2pmobile",
    )
    private val packageWords = Regex("bank|npci|phonepe|paytm|paisa|bhim|mobikwik|freecharge|netbanking|(^|[._])(upi|gpay|wallet)", RegexOption.IGNORE_CASE)
    private val labelWords = Regex(
        "\\b(bank|banks|banking|upi|bhim|paytm|phonepe|gpay|google pay|samsung pay|amazon pay|wallet|yono|imobile|payzapp|" +
            "cred|credit card|loan|loans|demat|trading|stocks|mutual funds?)\\b|బ్యాంక్|యూపీఐ",
        RegexOption.IGNORE_CASE,
    )
    private val known = ConcurrentHashMap<String, Boolean>()

    fun matches(pkg: String, label: String): Boolean =
        pkg in packages || packageWords.containsMatchIn(pkg) || labelWords.containsMatchIn(label)

    fun contains(context: Context, pkg: String): Boolean = known.getOrPut(pkg) {
        val manager = context.packageManager
        val label = try {
            manager.getApplicationLabel(manager.getApplicationInfo(pkg, 0)).toString()
        } catch (_: PackageManager.NameNotFoundException) {
            ""
        }
        matches(pkg, label)
    }
}

internal class FinanceBlockedException(label: String) : Exception("$label is a payment or bank app")
