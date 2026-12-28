package jp.k3286.scoresheet3x3

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.Context
import android.content.ContentResolver
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import java.io.ByteArrayOutputStream
import java.io.File
import org.json.JSONObject

/**
 * バスケ スコアシート - 3x3用
 *
 * 単一 Activity + WebView の構成です（既存スコアシートアプリと同じ方式）。
 * 本体（入力 UI・シート描画）は assets/app/ 以下の HTML/CSS/JS で実装し、
 * WebView ではできないことだけをブリッジで Android 側へ委ねます：
 * ファイル保存（SaveBridge）、シート共有（ShareBridge）、バックアップ
 * 読み込み（BackupBridge）、画面のスリープ防止（ScreenBridge）、
 * 更新確認・外部リンク（UpdateBridge）、背景写真（BgBridge）、バナー広告（BannerAd）、
 * 広告を消す買い切り（BillingBridge）、音声入力（VoiceBridge）。
 * データは WebView の localStorage に自動保存されます。
 * カメラ・OCR は使いません。マイクは試合情報・選手登録の音声入力で
 * マイクボタンを押したときだけ使います。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var bannerAd: BannerAd? = null
    private var saveBridge: SaveBridge? = null
    private var backupBridge: BackupBridge? = null
    private var bgBridge: BgBridge? = null
    private var voiceBridge: VoiceBridge? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        // targetSdk 35 以降のエッジツーエッジ対策：システムバーと
        // キーボード（IME）のインセットをルートビューのパディングにする。
        val rootView = webView.parent as? View
        if (rootView != null) {
            rootView.setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(
                    android.view.WindowInsets.Type.systemBars()
                )
                val ime = insets.getInsets(android.view.WindowInsets.Type.ime())
                v.setPadding(
                    bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom)
                )
                insets
            }
            rootView.requestApplyInsets()
        }
        webView.webViewClient = WebViewClient()
        // JavaScript の confirm()/alert() を Android のダイアログで表示する。
        // これが無いと WebView では confirm() が常に false を返してしまい、
        // 確認が必要な操作（新しい試合、記録の削除など）ができなくなる。
        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsConfirm(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setNegativeButton("キャンセル") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsAlert(
                view: WebView?, url: String?, message: String?, result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.confirm() }
                    .show()
                return true
            }
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // localStorage による自動保存
            builtInZoomControls = true
            displayZoomControls = false
            loadWithOverviewMode = true
            useWideViewPort = true
        }
        registerBridges()
        val ad = BannerAd(
            this, findViewById<FrameLayout>(R.id.adContainer), AdMobIds.BANNER_UNIT_ID
        )
        bannerAd = ad
        webView.addJavascriptInterface(ad.bridge(), "AndroidAd")
        setupBilling()
        webView.loadUrl("file:///android_asset/app/index.html")
    }

    /** JS ブリッジをまとめて登録する（名前は JS 側 window.AndroidX と対応） */
    private fun registerBridges() {
        fun <T> register(name: String, bridge: T): T {
            webView.addJavascriptInterface(bridge as Any, name)
            return bridge
        }
        saveBridge = register("AndroidSave", SaveBridge(this, webView))
        register("AndroidShare", ShareBridge(this))
        backupBridge = register("AndroidBackup", BackupBridge(this, webView))
        register("AndroidScreen", ScreenBridge(this))
        register("AndroidUpdate", UpdateBridge(this))
        register("AndroidBilling", BillingBridge(this))
        bgBridge = register("AndroidBg", BgBridge(this, webView))
        voiceBridge = register("AndroidVoice", VoiceBridge(this, webView))
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == SaveBridge.REQUEST_CREATE_DOCUMENT) {
            saveBridge?.handleCreateDocumentResult(resultCode, data)
        }
        if (requestCode == BackupBridge.REQUEST_PICK_BACKUP) {
            backupBridge?.handlePickResult(resultCode, data)
        }
        if (requestCode == BgBridge.REQUEST_PICK_BG) {
            bgBridge?.handlePickResult(resultCode, data)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == VoiceBridge.REQUEST_RECORD_AUDIO) {
            val granted = grantResults.isNotEmpty() &&
                grantResults[0] == PackageManager.PERMISSION_GRANTED
            if (granted) {
                voiceBridge?.startListening()
            } else {
                // 権限が拒否されたら JS 側へエラーとして伝える
                voiceBridge?.notifyError(VoiceBridge.ERROR_PERMISSION_DENIED)
            }
        }
    }

    override fun onPause() {
        bannerAd?.pause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        bannerAd?.resume()
    }

    override fun onDestroy() {
        voiceBridge?.release()
        voiceBridge = null
        bannerAd?.destroy()
        bannerAd = null
        billingClient?.endConnection()
        billingClient = null
        super.onDestroy()
    }

    companion object {
        // 広告を消す買い切り商品ID（Play Console に同IDで登録する）
        private const val REMOVE_ADS_PRODUCT_ID = "remove_ads"
        private const val PREFS_NAME = "scoresheet3x3_prefs"
        private const val PREF_ADS_REMOVED = "ads_removed"
    }

    /* ---------- 広告を消す買い切り（Google Play Billing） ----------
       既存スコアシートアプリと同じ形。商品IDは REMOVE_ADS_PRODUCT_ID。
       Play Console に同IDの買い切り商品を登録するまでは購入画面は開かず、
       案内メッセージだけ出す（落ちない）。購入・復元の結果は必ず JS へ知らせる。
       購入状態は起動時に queryPurchases で確認し、前回購入済みだった場合は
       SharedPreferences のキャッシュで起動直後から広告を出さない。 */
    private var billingClient: BillingClient? = null
    private var removeAdsProduct: ProductDetails? = null

    private fun setupBilling() {
        val removed = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(PREF_ADS_REMOVED, false)
        bannerAd?.adsRemoved = removed
        if (removed) bannerAd?.setVisible(false)
        try {
            val client = BillingClient.newBuilder(this)
                .setListener { result, purchases ->
                    if (result.responseCode ==
                        BillingClient.BillingResponseCode.OK &&
                        purchases != null
                    ) {
                        purchases.forEach { handlePurchase(it) }
                    } else if (result.responseCode ==
                        BillingClient.BillingResponseCode.USER_CANCELED
                    ) {
                        // キャンセルも知らせる（JS側の処理中表示を終わらせるため）
                        notifyBillingMessage("購入をキャンセルしました。")
                    } else {
                        notifyBillingMessage("購入手続きが完了しませんでした。時間をおいてお試しください。")
                    }
                }
                .enablePendingPurchases(
                    PendingPurchasesParams.newBuilder()
                        .enableOneTimeProducts().build()
                )
                .build()
            billingClient = client
            connectBilling { queryRemoveAdsState() }
        } catch (e: Exception) {
            // 課金が使えなくても本体は止めない
            billingClient = null
        }
    }

    private fun connectBilling(onFail: () -> Unit = {}, onReady: () -> Unit) {
        val client = billingClient
        if (client == null) { onFail(); return }
        if (client.isReady) { onReady(); return }
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (result.responseCode ==
                    BillingClient.BillingResponseCode.OK
                ) onReady() else onFail()
            }
            override fun onBillingServiceDisconnected() { /* 次回操作時に再接続 */ }
        })
    }

    /**
     * 購入状態と商品価格を確認して JS へ通知する（起動時・復元時）。
     * reportRestore=true（「購入を復元」ボタン）のときは、確認が終わってから
     * 結果（復元できた／購入が見つからない／確認できない理由）を必ず知らせる。
     */
    private fun queryRemoveAdsState(reportRestore: Boolean = false) {
        val client = billingClient
        if (client == null) {
            if (reportRestore) notifyBillingMessage(
                "購入状態を確認できませんでした。アプリを再起動してお試しください。")
            return
        }
        val params = QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.INAPP)
            .build()
        client.queryPurchasesAsync(params) { result, purchases ->
            if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                val owned = purchases.any {
                    it.products.contains(REMOVE_ADS_PRODUCT_ID) &&
                        it.purchaseState == Purchase.PurchaseState.PURCHASED
                }
                purchases.forEach { handlePurchase(it) }
                if (!owned) setAdsRemoved(false)
                if (reportRestore) notifyBillingMessage(
                    if (owned)
                        "購入を復元しました。広告は表示されません。"
                    else
                        "購入が見つかりませんでした。このGoogleアカウントでの購入履歴がありません。"
                )
            } else if (reportRestore) {
                notifyBillingMessage(
                    "購入状態を確認できませんでした。" +
                        billingErrorHint(result.responseCode) +
                        "時間をおいてお試しください。"
                )
            }
        }
        val productParams = QueryProductDetailsParams.newBuilder()
            .setProductList(listOf(
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(REMOVE_ADS_PRODUCT_ID)
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build()
            )).build()
        client.queryProductDetailsAsync(productParams) { result, details ->
            if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                removeAdsProduct = details.productDetailsList.firstOrNull()
                val price = removeAdsProduct
                    ?.oneTimePurchaseOfferDetailsList?.firstOrNull()?.formattedPrice
                if (price != null) {
                    runOnUiThread {
                        webView.evaluateJavascript(
                            "window.__onRemoveAdsPrice && window.__onRemoveAdsPrice(" +
                                JSONObject.quote(price) + ")", null
                        )
                    }
                }
            }
        }
    }

    /** 課金エラーの理由を、利用者に分かる短い言葉にする */
    private fun billingErrorHint(code: Int): String = when (code) {
        BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE,
        BillingClient.BillingResponseCode.NETWORK_ERROR ->
            "通信できませんでした。"
        BillingClient.BillingResponseCode.BILLING_UNAVAILABLE ->
            "この端末ではGoogle Playの購入を利用できません。"
        BillingClient.BillingResponseCode.USER_CANCELED ->
            "キャンセルされました。"
        else -> ""
    }

    private fun handlePurchase(purchase: Purchase) {
        if (!purchase.products.contains(REMOVE_ADS_PRODUCT_ID)) return
        if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) return
        setAdsRemoved(true)
        if (!purchase.isAcknowledged) {
            val ackParams = AcknowledgePurchaseParams
                .newBuilder().setPurchaseToken(purchase.purchaseToken).build()
            billingClient?.acknowledgePurchase(ackParams) { }
        }
    }

    private fun setAdsRemoved(removed: Boolean) {
        bannerAd?.adsRemoved = removed
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putBoolean(PREF_ADS_REMOVED, removed).apply()
        runOnUiThread {
            if (removed) bannerAd?.setVisible(false)
            webView.evaluateJavascript(
                "window.__onAdsRemoved && window.__onAdsRemoved(" + removed + ")", null
            )
        }
    }

    private fun notifyBillingMessage(msg: String) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__onBillingMessage && window.__onBillingMessage(" +
                    JSONObject.quote(msg) + ")", null
            )
        }
    }

    /** 「広告を消す」ボタンから呼ばれる。商品未登録・接続不可でも落ちない */
    fun buyRemoveAds() {
        if (bannerAd?.adsRemoved == true) {
            setAdsRemoved(true)
            notifyBillingMessage("購入済みです。広告は表示されません。")
            return
        }
        connectBilling(onFail = {
            notifyBillingMessage("現在購入できません。時間をおいてお試しください。")
        }) {
            val client = billingClient
            val product = removeAdsProduct
            if (client == null || product == null) {
                // 商品が未登録、または価格取得がまだの場合
                queryRemoveAdsState()
                notifyBillingMessage("現在購入できません。時間をおいてお試しください。")
                return@connectBilling
            }
            val flowParams = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(listOf(
                    BillingFlowParams.ProductDetailsParams
                        .newBuilder().setProductDetails(product).build()
                )).build()
            runOnUiThread { client.launchBillingFlow(this, flowParams) }
        }
    }

    /** 「購入を復元」ボタンから呼ばれる */
    fun restorePurchases() {
        connectBilling(onFail = {
            notifyBillingMessage("購入状態を確認できませんでした。時間をおいてお試しください。")
        }) {
            queryRemoveAdsState(reportRestore = true)
        }
    }

    /**
     * JavaScript 側の window.AndroidVoice.startRecognition() から呼ばれ、
     * Android 標準の音声認識（SpeechRecognizer）で日本語の発話を取得し、
     * 結果を window.onVoiceResult(text) / window.onVoiceError(code) で返す。
     * WebView 単体では音声認識が動かないためのネイティブブリッジ
     * （既存一般用アプリの VoiceBridge と同じ形。欄横マイクのひと言入力用）。
     * 音声は端末の音声認識サービスで処理され、アプリは保存・送信しない。
     */
    class VoiceBridge(
        private val context: Context,
        private val webView: WebView
    ) {
        companion object {
            const val REQUEST_RECORD_AUDIO = 1001
            const val ERROR_PERMISSION_DENIED = -1
            const val ERROR_RECOGNIZER_UNAVAILABLE = -2
        }

        private var recognizer: SpeechRecognizer? = null

        @JavascriptInterface
        fun startRecognition() {
            val activity = context as? Activity ?: return
            // SpeechRecognizer の生成・開始と権限要求はメインスレッドで行う
            activity.runOnUiThread {
                if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
                    PackageManager.PERMISSION_GRANTED
                ) {
                    startListening()
                } else {
                    activity.requestPermissions(
                        arrayOf(Manifest.permission.RECORD_AUDIO),
                        REQUEST_RECORD_AUDIO
                    )
                }
            }
        }

        /** JavaScript 側から認識を止める（進行中の発話は破棄する） */
        @JavascriptInterface
        fun stopRecognition() {
            val activity = context as? Activity ?: return
            activity.runOnUiThread { destroyRecognizer() }
        }

        /**
         * 振動フィードバック（聞き取り開始時）。navigator.vibrate は
         * Android WebView では実際には振動しないことがあるため、
         * アプリ内では JavaScript 側から常にこちらを使う。
         */
        @JavascriptInterface
        fun vibrate(ms: Long) {
            try {
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE)
                        as? VibratorManager)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                } ?: return
                if (!vibrator.hasVibrator()) return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(
                        VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(ms)
                }
            } catch (e: Exception) {
                // 振動できない端末では何もしない
            }
        }

        /** 権限が許可された状態で認識を開始する。メインスレッドで呼ぶこと。 */
        fun startListening() {
            val activity = context as? Activity ?: return
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                notifyError(ERROR_RECOGNIZER_UNAVAILABLE)
                return
            }
            // 認識中にもう一度呼ばれた場合は、前の認識を破棄してやり直す
            destroyRecognizer()
            val r = SpeechRecognizer.createSpeechRecognizer(activity)
            recognizer = r
            r.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onError(error: Int) {
                    notifyError(error)
                }

                override fun onResults(results: Bundle?) {
                    val texts =
                        results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = texts?.firstOrNull().orEmpty()
                    if (text.isNotEmpty()) {
                        notifyResult(text)
                    } else {
                        notifyError(SpeechRecognizer.ERROR_NO_MATCH)
                    }
                }
            })
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                )
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ja-JP")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            try {
                r.startListening(intent)
            } catch (e: Exception) {
                notifyError(ERROR_RECOGNIZER_UNAVAILABLE)
            }
        }

        /** Activity 破棄時に認識を止めてリソースを解放する */
        fun release() {
            destroyRecognizer()
        }

        private fun destroyRecognizer() {
            try {
                recognizer?.cancel()
                recognizer?.destroy()
            } catch (e: Exception) {
                // 破棄時の例外は無視する
            }
            recognizer = null
        }

        private fun notifyResult(text: String) {
            evalJs("window.onVoiceResult && window.onVoiceResult(" +
                JSONObject.quote(text) + ")")
        }

        fun notifyError(code: Int) {
            evalJs("window.onVoiceError && window.onVoiceError(" + code + ")")
        }

        private fun evalJs(js: String) {
            (context as? Activity)?.runOnUiThread {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    class BillingBridge(private val context: Context) {
        @JavascriptInterface
        fun buyRemoveAds() {
            (context as? MainActivity)?.buyRemoveAds()
        }
        @JavascriptInterface
        fun restorePurchases() {
            (context as? MainActivity)?.restorePurchases()
        }
    }

    /**
     * JavaScript 側の window.AndroidSave.saveFile(base64, fileName, mimeType)
     * から呼ばれ、ACTION_CREATE_DOCUMENT で保存先を選ばせて書き込むブリッジ
     * （既存スコアシートアプリと同じ方式）。
     * 結果は window.onSaveResult(ok, reason) で JS へ返し、Toast でも知らせる。
     */
    class SaveBridge(
        private val context: Context,
        private val webView: WebView
    ) {
        companion object {
            const val REQUEST_CREATE_DOCUMENT = 1002
            private const val PREFS_NAME = "save-pending"
            private const val KEY_NAME = "fileName"
            private const val KEY_MIME = "mimeType"
        }

        private fun pendingFile(): File =
            File(File(context.cacheDir, "save-pending"), "pending.bin")

        private fun prefs() =
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        private fun pendingName(): String = prefs().getString(KEY_NAME, "") ?: ""

        private fun clearPending() {
            try { pendingFile().delete() } catch (e: Exception) { /* 消せなくても次回上書きされる */ }
            prefs().edit().remove(KEY_NAME).remove(KEY_MIME).commit()
        }

        @JavascriptInterface
        fun saveFile(base64Data: String, fileName: String, mimeType: String) {
            val activity = context as? Activity ?: return
            val safeName = fileName.replace(Regex("[/\\\\]"), "_").trim()
                .ifEmpty { "scoresheet" }
            val safeMime = mimeType.trim().ifEmpty { "*/*" }
            val bytes = try {
                if (base64Data.isBlank()) throw IllegalArgumentException("empty")
                Base64.decode(base64Data, Base64.DEFAULT)
            } catch (e: Exception) {
                notifyResult(false, true, "保存するデータの読み取りに失敗しました")
                return
            }
            if (bytes.isEmpty()) {
                notifyResult(false, true, "保存するデータが空でした")
                return
            }
            // 保存先選択中に Activity 再生成・プロセス終了が起きても
            // 失われないよう、先にファイルへ退避してから画面を開く
            try {
                val file = pendingFile()
                file.parentFile?.mkdirs()
                file.writeBytes(bytes)
                check(file.length() == bytes.size.toLong()) { "size mismatch" }
                prefs().edit()
                    .putString(KEY_NAME, safeName)
                    .putString(KEY_MIME, safeMime)
                    .commit()
            } catch (e: Exception) {
                clearPending()
                notifyResult(false, true, "保存の準備に失敗しました（${errorTag(e)}）")
                return
            }
            activity.runOnUiThread {
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = safeMime
                    putExtra(Intent.EXTRA_TITLE, safeName)
                }
                try {
                    activity.startActivityForResult(intent, REQUEST_CREATE_DOCUMENT)
                } catch (e: Exception) {
                    clearPending()
                    notifyResult(false, true, "保存先を選ぶ画面を開けませんでした（${errorTag(e)}）")
                }
            }
        }

        /** ACTION_CREATE_DOCUMENT の結果を受け取り、選択された Uri へ書き込む */
        fun handleCreateDocumentResult(resultCode: Int, data: Intent?) {
            val uri = data?.data
            val name = pendingName()
            if (resultCode != Activity.RESULT_OK) {
                clearPending()
                notifyResult(false, false, "キャンセルされました", name)
                return
            }
            if (uri == null) {
                clearPending()
                notifyResult(false, true, "保存先が選ばれませんでした", name)
                return
            }
            Thread {
                try {
                    val file = pendingFile()
                    if (!file.exists() || file.length() == 0L) {
                        throw IllegalStateException("pending data missing")
                    }
                    writeToUri(uri, file.readBytes())
                } catch (e: Exception) {
                    clearPending()
                    notifyResult(false, true, "保存先へ書き込めませんでした（${errorTag(e)}）", name)
                    return@Thread
                }
                clearPending()
                notifyResult(true, true, null, name)
            }.start()
        }

        private fun writeToUri(uri: Uri, bytes: ByteArray) {
            val resolver = context.contentResolver
            val out = try {
                resolver.openOutputStream(uri, "wt")
            } catch (e: IllegalArgumentException) {
                resolver.openOutputStream(uri)
            } ?: throw IllegalStateException("output stream is null")
            out.use {
                it.write(bytes)
                it.flush()
            }
        }

        private fun errorTag(e: Exception): String {
            val msg = (e.message ?: "").take(60)
            return if (msg.isEmpty()) e.javaClass.simpleName
            else e.javaClass.simpleName + ": " + msg
        }

        private fun notifyResult(
            ok: Boolean,
            showToast: Boolean,
            reason: String?,
            name: String = pendingName()
        ) {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                if (showToast) {
                    val msg = if (ok) {
                        if (name.isNotEmpty()) "保存しました：$name" else "保存しました"
                    } else {
                        "保存に失敗しました（${reason ?: "理由不明"}）"
                    }
                    Toast.makeText(
                        context, msg,
                        if (ok) Toast.LENGTH_SHORT else Toast.LENGTH_LONG
                    ).show()
                }
                webView.evaluateJavascript(
                    "window.onSaveResult && window.onSaveResult(" + ok + ", " +
                        JSONObject.quote(reason ?: "") + ")", null
                )
            }
        }
    }

    /**
     * JavaScript 側の window.AndroidShare.shareFile(base64, fileName, mimeType)
     * から呼ばれ、ファイルをキャッシュ領域に置いて ShareFileProvider 経由で
     * ACTION_SEND の共有シートを開くブリッジ（LINE などへ直接送るため）。
     * 共有のたびに別のフォルダへ置き、同名上書きで共有先が古い内容を
     * 読む事故を防ぐ。失敗したら理由つきで知らせる。
     */
    class ShareBridge(private val context: Context) {
        @JavascriptInterface
        fun shareFile(base64Data: String, fileName: String, mimeType: String) {
            val activity = context as? Activity ?: return
            val safeName = fileName.replace(Regex("[/\\\\]"), "_").trim()
                .ifEmpty { "scoresheet" }
            val safeMime = mimeType.trim().ifEmpty { "*/*" }
            val bytes = try {
                if (base64Data.isBlank()) throw IllegalArgumentException("empty")
                Base64.decode(base64Data, Base64.DEFAULT)
            } catch (e: Exception) {
                toast(activity, "共有の準備に失敗しました（共有するデータの読み取りに失敗しました）")
                return
            }
            if (bytes.isEmpty()) {
                toast(activity, "共有の準備に失敗しました（共有するデータが空でした）")
                return
            }
            Thread {
                try {
                    val stamp = System.currentTimeMillis().toString()
                    val dir = File(File(context.cacheDir, "share"), stamp)
                    dir.mkdirs()
                    val file = File(dir, safeName)
                    file.writeBytes(bytes)
                    check(file.length() == bytes.size.toLong()) { "size mismatch" }
                    val uri = Uri.parse(
                        "content://${context.packageName}.fileprovider/share/" +
                            stamp + "/" + Uri.encode(safeName)
                    )
                    activity.runOnUiThread {
                        val intent = Intent(Intent.ACTION_SEND).apply {
                            type = safeMime
                            putExtra(Intent.EXTRA_STREAM, uri)
                            // 一部の共有先（LINE等）は ClipData 経由でしか
                            // 読み取り権限を受け取れず、無言で何も起きない
                            clipData = ClipData.newUri(
                                context.contentResolver, safeName, uri
                            )
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        try {
                            activity.startActivity(Intent.createChooser(intent, "共有"))
                        } catch (e: Exception) {
                            toast(
                                activity,
                                "共有できるアプリが見つかりませんでした（${e.javaClass.simpleName}）"
                            )
                        }
                    }
                } catch (e: Exception) {
                    toast(activity, "共有の準備に失敗しました（${e.javaClass.simpleName}）")
                }
            }.start()
        }

        private fun toast(activity: Activity, msg: String) {
            activity.runOnUiThread {
                Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            }
        }
    }

    /**
     * JavaScript 側の window.AndroidBackup.pickBackup() から呼ばれ、
     * バックアップファイル（JSON）をドキュメントUIから選んでテキストとして読み、
     * window.onBackupFile(text) / window.onBackupError(code) で返すブリッジ。
     */
    class BackupBridge(
        private val context: Context,
        private val webView: WebView
    ) {
        companion object {
            const val REQUEST_PICK_BACKUP = 1005
            const val ERROR_CANCELLED = 1
            const val ERROR_OPEN_FAILED = 2
        }

        @JavascriptInterface
        fun pickBackup() {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                try {
                    activity.startActivityForResult(intent, REQUEST_PICK_BACKUP)
                } catch (e: Exception) {
                    notifyError(ERROR_OPEN_FAILED)
                }
            }
        }

        fun handlePickResult(resultCode: Int, data: Intent?) {
            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                notifyError(ERROR_CANCELLED)
                return
            }
            Thread {
                var text: String? = null
                try {
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        val bytes = input.readBytes()
                        if (bytes.size <= 32 * 1024 * 1024) {
                            text = String(bytes, Charsets.UTF_8)
                        }
                    }
                } catch (e: Exception) {
                    text = null
                }
                val t = text
                if (t != null) {
                    notifyJs("onBackupFile", JSONObject.quote(t))
                } else {
                    notifyError(ERROR_OPEN_FAILED)
                }
            }.start()
        }

        private fun notifyError(code: Int) {
            notifyJs("onBackupError", code.toString())
        }

        private fun notifyJs(fn: String, arg: String) {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.$fn && window.$fn($arg)", null
                )
            }
        }
    }

    /**
     * JavaScript 側の window.AndroidScreen.setKeepScreenOn(true/false) から呼ばれ、
     * Activity の FLAG_KEEP_SCREEN_ON を切り替える（試合中のスリープ防止）。
     */
    class ScreenBridge(private val context: Context) {
        @JavascriptInterface
        fun setKeepScreenOn(on: Boolean) {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                if (on) {
                    activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }
    }

    /**
     * JavaScript 側の window.AndroidUpdate.openStorePage() / openUrl(url) から
     * 呼ばれ、Google Play の自アプリページや https リンクをブラウザで開くブリッジ。
     */
    class UpdateBridge(private val context: Context) {
        @JavascriptInterface
        fun openStorePage() {
            openUrl("https://play.google.com/store/apps/details?id=" + context.packageName)
        }

        @JavascriptInterface
        fun openUrl(url: String) {
            if (!url.startsWith("https://")) return
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) {
                    Toast.makeText(context, "リンクを開けませんでした", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    /**
     * JavaScript 側の window.AndroidBg.pickImage() から呼ばれ、写真を1枚選ばせて、
     * 背景用に縮小した JPEG を data URL として window.__bgPicked へ返します
     * （既存スコアシートアプリと同じ方式）。
     * 選んだ写真は端末の外へ出ません（WebView の localStorage に保存されるだけ）。
     */
    class BgBridge(
        private val context: Context,
        private val webView: WebView
    ) {
        companion object {
            // 1002=保存、1005=バックアップと衝突しない値
            const val REQUEST_PICK_BG = 1006
        }

        /** 背景用の写真をドキュメントUIから選ぶ */
        @JavascriptInterface
        fun pickImage() {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                }
                try {
                    activity.startActivityForResult(intent, REQUEST_PICK_BG)
                } catch (e: Exception) {
                    notifyPicked("")
                }
            }
        }

        /** 写真選択の結果を受け取り、縮小して JS へ返す */
        fun handlePickResult(resultCode: Int, data: Intent?) {
            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                // キャンセルも知らせる（JS側の処理中表示を終わらせるため）
                notifyPicked("")
                return
            }
            Thread {
                var dataUrl: String? = null
                try {
                    val bitmap = decodeImageDownscaled(context.contentResolver, uri, 1280)
                    if (bitmap != null) {
                        val baos = ByteArrayOutputStream()
                        bitmap.compress(Bitmap.CompressFormat.JPEG, 82, baos)
                        dataUrl = "data:image/jpeg;base64," +
                            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                    }
                } catch (e: Exception) {
                    dataUrl = null
                }
                // 失敗時も空文字で知らせて処理中表示を終わらせる
                notifyPicked(dataUrl ?: "")
            }.start()
        }

        private fun notifyPicked(dataUrl: String) {
            val activity = context as? Activity ?: return
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.__bgPicked && window.__bgPicked(" +
                        JSONObject.quote(dataUrl) + ")", null
                )
            }
        }
    }
}

/**
 * 画像を「長い辺が maxSide 以下」になるよう、デコード時にサンプリングして
 * 読み込む共通処理（背景写真用。既存スコアシートアプリと同じ）。
 * フル解像度のままデコードすると大きなカメラ写真でメモリ不足になるため、
 * 画像の読み込みは必ずこの経路を通す。EXIF の向きも反映する。
 */
private fun decodeImageDownscaled(
    resolver: ContentResolver,
    uri: Uri,
    maxSide: Int
): Bitmap? {
    return try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        val longest = maxOf(bounds.outWidth, bounds.outHeight)
        while (longest / sample > maxSide) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val decoded = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, opts)
        } ?: return null
        applyExifOrientation(resolver, uri, decoded)
    } catch (t: Throwable) {
        null
    }
}

/** EXIF の回転情報を Bitmap に反映する（回転が不要／失敗したときは元のまま） */
private fun applyExifOrientation(
    resolver: ContentResolver,
    uri: Uri,
    bitmap: Bitmap
): Bitmap {
    return try {
        var result = bitmap
        resolver.openInputStream(uri)?.use { input ->
            val exif = ExifInterface(input)
            val orientation = exif.getAttributeInt(
                ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL
            )
            val degrees = when (orientation) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
            if (degrees != 0f) {
                val matrix = Matrix().apply { postRotate(degrees) }
                val rotated = Bitmap.createBitmap(
                    bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true
                )
                if (rotated !== bitmap) result = rotated
            }
        }
        result
    } catch (t: Throwable) {
        bitmap
    }
}
