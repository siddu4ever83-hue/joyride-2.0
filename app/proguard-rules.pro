# Preserve Kotlin generic signatures and runtime annotations for QuickJS type converters and coroutines.
-keepattributes Signature,InnerClasses,EnclosingMethod,RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations

-keep class com.dokar.quickjs.** { *; }
-dontwarn com.dokar.quickjs.**
-keepclassmembers class inc.fun.joyride.skydive.MultiProviderSession { *; }

# The wake word engine reads these classes and fields from native code.
-keep class com.k2fsa.sherpa.onnx.** { *; }

# The WebRTC AAR ships without consumer rules. Its native library looks up
# these callbacks, their declaring classes and their parameter types by name.
-keepclasseswithmembers,includedescriptorclasses class org.webrtc.** {
    @org.webrtc.CalledByNative *;
}
-keepclasseswithmembers,includedescriptorclasses class org.jni_zero.** {
    @org.jni_zero.CalledByNative *;
}
