package inc.`fun`.joyride.skydive

import org.junit.Assert.*
import org.junit.Test

class FinanceAppsTest {
    @Test fun paymentUpiAndBankAppsAreRecognized() {
        for ((pkg, label) in listOf(
            "com.phonepe.app" to "PhonePe",
            "com.google.android.apps.nbu.paisa.user" to "Google Pay",
            "net.one97.paytm" to "Paytm",
            "in.org.npci.upiapp" to "BHIM",
            "com.sbi.lotusintouch" to "YONO SBI",
            "com.canarabank.mobility" to "Canara ai1",
            "example.unknown.app" to "Telangana Grameena Bank",
            "example.other.app" to "My UPI",
        )) assertTrue(pkg, FinanceApps.matches(pkg, label))
    }

    @Test fun everydayAppsKeepWorking() {
        for ((pkg, label) in listOf(
            "com.google.android.youtube" to "YouTube",
            "com.whatsapp" to "WhatsApp",
            "com.instagram.android" to "Instagram",
            "com.android.chrome" to "Chrome",
            "com.android.settings" to "Settings",
            "com.google.android.apps.maps" to "Maps",
            "com.motorola.launcher3" to "Moto App Launcher",
            "com.android.vending" to "Google Play Store",
        )) assertFalse(pkg, FinanceApps.matches(pkg, label))
    }
}
