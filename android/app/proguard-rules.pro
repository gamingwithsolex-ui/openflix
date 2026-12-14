# CINOVA R8 / ProGuard rules
-keepattributes SourceFile,LineNumberTable,JavascriptInterface
-keepclassmembers class * {
  @android.webkit.JavascriptInterface <methods>;
}
-renamesourcefileattribute SourceFile
