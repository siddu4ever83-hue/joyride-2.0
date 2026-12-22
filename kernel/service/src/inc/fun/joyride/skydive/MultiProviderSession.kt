package inc.`fun`.joyride.skydive

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityWindowInfo
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.function
import inc.`fun`.joyride.ProviderConfig
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.coroutines.resume

/** Runs free/BYOK AI providers (Gemini, Gemini Live, Claude, OpenAI, DeepSeek, OpenRouter, Ollama, Demo). */
internal class MultiProviderSession(
    private val owner: SkydiveForeground,
    private val ax: SkydiveWindows,
    private val configJson: JSONObject,
    private val initialTask: String,
    private val voiceLoop: Boolean,
    private val captureSize: Pair<Int, Int>,
) : AutoCloseable {
    companion object {
        @Volatile private var cachedBundleCode: String? = null
        private const val MAX_CONVERSATION_MESSAGES = 6
        private const val MAX_ACTION_REPAIRS = 1
        // Lets the speaker's tail and room echo die down before the mic opens.
        private const val ECHO_TAIL_MS = 400L
        private const val ECHO_WINDOW_MS = 5_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val kernelDispatcher = Executors.newSingleThreadExecutor { Thread(it, "Joyride-Brain") }.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + kernelDispatcher)
    private val providerStore by lazy { ProviderConfig(owner) }
    private val confirmOverlay = SkydiveConfirmOverlay(ax)
    private val history = mutableListOf<String>()
    private val conversationHistory = ArrayDeque<Pair<String, String>>(MAX_CONVERSATION_MESSAGES + 2)
    private val activeConfig = JSONObject(configJson.toString()).put("stream", true)
    private val failedModels = mutableSetOf<String>()
    private var taskCounter = 0

    private class HttpStatusException(val status: Int, val body: String, message: String) : IOException(message)

    private sealed class LaunchOutcome {
        data class AlreadyForeground(val label: String, val pkg: String) : LaunchOutcome()
        data class Launched(val label: String, val pkg: String, val verified: Boolean) : LaunchOutcome()
        data class Ambiguous(val query: String, val candidates: List<String>) : LaunchOutcome()
        data class NotFound(val query: String) : LaunchOutcome()
    }

    private data class StepExecOutcome(
        val ok: Boolean,
        val timedOut: Boolean = false,
        val committed: Boolean = false,
        val confirmedDispatched: Boolean = false,
        val alreadySatisfied: Boolean = false,
        val launchedPackage: String = "",
        val launchedLabel: String = "",
        val ambiguousCandidates: List<String> = emptyList(),
        val message: String = "",
    )

    private var js: QuickJs? = null
    private var lastCallJson: String? = null
    private var cachedLiveModels: List<String>? = null
    private var liveSocket: GeminiLiveSocket? = null
    private var liveReady = false
    private var speech: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var activeJob: Job? = null
    @Volatile private var closed = false
    @Volatile private var busy = false
    @Volatile private var lastFailureReason: String? = null
    @Volatile private var lastSpokenLen = 0
    @Volatile private var pendingUtterance: String? = null
    @Volatile private var speechDeadline = 0L
    @Volatile private var speechEndedAt = 0L
    @Volatile private var lastSpokenText = ""
    // Null means the recognizer rejected Telugu and the phone's own language is used.
    private var recognitionLanguage: String? = "te-IN"
    private val wakeWord = WakeWord(owner, onWake = { wakeUp() }, onProblem = { owner.showBanner("పేరు వినలేకపోతున్నాను. 🎤 నొక్కండి ($it)") })
    private val button = SkydiveFloatingButton(ax, onTap = { toggleMic() }, onHold = { talkNow() })
    private var micOff = false
    private var followUp = false
    @Volatile private var ttsReady = false
    private val listenAgain = Runnable { rest() }

    fun start() {
        main.post {
            tts = TextToSpeech(owner) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    ttsReady = true
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) = speechFinished(utteranceId)
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) = speechFinished(utteranceId)
                        override fun onError(utteranceId: String?, errorCode: Int) = speechFinished(utteranceId)
                        override fun onStop(utteranceId: String?, interrupted: Boolean) = speechFinished(utteranceId)
                    })
                }
            }
        }
        scope.launch {
            try {
                initKernel()
                main.post {
                    owner.connected(voice = initialTask.isEmpty())
                    if (initialTask.isNotEmpty()) {
                        launchTask(initialTask)
                    } else if (voiceLoop) {
                        rest()
                        owner.showBanner("“జానీ” అని పిలవండి")
                    } else {
                        listenForCommand()
                    }
                }
            } catch (e: Exception) {
                Log.w("Joyride", "Multi-provider start failed", e)
                fail("Could not start AI session: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    private fun stripImportsAndExports(src: String): String {
        val out = StringBuilder(src.length)
        var inImport = false
        for (line in src.lineSequence()) {
            val trimmed = line.trimStart()
            if (inImport) {
                if (trimmed.endsWith(";")) inImport = false
                continue
            }
            if (trimmed.startsWith("import ")) {
                if (!trimmed.endsWith(";")) inImport = true
                continue
            }
            out.append(line.removePrefix("export ")).append('\n')
        }
        return out.toString()
    }

    private suspend fun initKernel() {
        val engine = QuickJs.create(kernelDispatcher)
        engine.function("deliverResult") { args ->
            lastCallJson = args.firstOrNull() as? String
            Unit
        }
        val combined = cachedBundleCode ?: run {
            fun asset(name: String) = owner.assets.open("skydive/$name").bufferedReader().use { it.readText() }
            listOf("safety.mjs", "providers.mjs", "multi_host.mjs").joinToString("\n") { file ->
                stripImportsAndExports(asset(file))
            }.also { cachedBundleCode = it }
        }
        // End with void 0 so QuickJS yields undefined -> Unit instead of the globalThis.multiCall function object.
        engine.evaluate<Unit>(combined + "\nvoid 0;")
        js = engine
    }

    private suspend fun callKernel(method: String, payload: JSONObject): JSONObject =
        withContext(kernelDispatcher) {
            val engine = js ?: error("Brain closed")
            val mLiteral = JSONObject.quote(method)
            val pLiteral = JSONObject.quote(payload.toString())
            lastCallJson = null
            engine.evaluate<Unit>("deliverResult(globalThis.multiCall($mLiteral, $pLiteral));\nvoid 0;")
            val raw = lastCallJson ?: error("Kernel returned empty payload")
            lastCallJson = null
            JSONObject(raw)
        }

    fun interrupt() {
        if (confirmOverlay.isShowing) return
        activeJob?.cancel()
        busy = false
        confirmOverlay.cancel()
        main.post {
            tts?.stop()
            speechFinished(pendingUtterance)
            if (closed) return@post
            if (initialTask.isEmpty() && voiceLoop) scheduleListening(ECHO_TAIL_MS)
            else if (initialTask.isNotEmpty()) owner.end("Stopped by touch")
        }
    }

    /** Called on the main thread when a payment or bank app appears or goes away. */
    fun setPaused(paused: Boolean) {
        if (closed) return
        if (!paused) {
            if (voiceLoop) scheduleListening(700)
            return
        }
        activeJob?.cancel()
        busy = false
        confirmOverlay.cancel()
        speech?.destroy()
        speech = null
        followUp = false
        wakeWord.stop()
        if (voiceLoop && initialTask.isEmpty()) button.show(SkydiveFloatingButton.Mode.OFF)
        tts?.stop()
        speechFinished(pendingUtterance)
        if (initialTask.isNotEmpty()) owner.end("Stopped: payment or bank app opened")
        else scheduleListening(1_000)
    }

    /** Fails the running task quietly instead of reading or capturing a payment screen. */
    private suspend fun ensureNotPaused() {
        withContext(Dispatchers.Main) { owner.observe() }
        if (closed || owner.paused) throw CancellationException("Payment or bank app is open")
    }

    private fun launchTask(taskText: String) {
        if (closed || owner.paused || taskText.isBlank()) return
        wakeWord.stop()
        owner.hideBanner()
        if (voiceLoop && initialTask.isEmpty()) button.show(SkydiveFloatingButton.Mode.WORKING)
        activeJob?.cancel()
        activeJob = scope.launch {
            val command = runCatching {
                callKernel("normalizeSpeech", JSONObject().put("text", taskText.trim())).optString("text")
            }.getOrDefault("").ifBlank { taskText.trim() }
            if (command == "stop") {
                main.post { if (!closed) owner.end("Stopped by voice") }
                return@launch
            }
            executeGoal(command)
            if (!closed && initialTask.isEmpty() && voiceLoop) {
                // Opening the mic while Joy is still talking makes it answer its own voice.
                while (!closed && isSpeaking()) delay(80)
                // A question from Joy deserves an answer without calling its name again.
                followUp = lastFailureReason == null && lastSpokenLen > 0 && lastSpokenText.trimEnd().endsWith("?")
                scheduleListening(ECHO_TAIL_MS)
            } else if (!closed) {
                val failure = lastFailureReason
                val waitMs = when {
                    failure != null -> 2500L
                    lastSpokenLen > 0 -> (lastSpokenLen * 48L).coerceIn(1500L, 6500L)
                    else -> 1200L
                }
                delay(waitMs)
                main.post { if (!closed) owner.end(failure) }
            }
        }
    }

    private fun isSpeaking(): Boolean =
        pendingUtterance != null && SystemClock.elapsedRealtime() < speechDeadline

    private fun speechFinished(utteranceId: String?) {
        if (utteranceId != null && utteranceId == pendingUtterance) {
            pendingUtterance = null
            speechEndedAt = SystemClock.elapsedRealtime()
        }
    }

    /** One pending return to rest at most, so two listeners never compete for the mic. */
    private fun scheduleListening(delayMs: Long) {
        main.removeCallbacks(listenAgain)
        main.postDelayed(listenAgain, delayMs)
    }

    private fun isOwnEcho(heard: String): Boolean {
        if (SystemClock.elapsedRealtime() - speechEndedAt > ECHO_WINDOW_MS) return false
        fun words(text: String) = text.lowercase().split(Regex("[^\\p{L}\\p{M}\\p{N}]+")).filter { it.isNotEmpty() }
        val heardWords = words(heard)
        if (heardWords.size < 3) return false
        val spoken = words(lastSpokenText).toSet()
        return heardWords.count { it in spoken } >= heardWords.size * 0.8
    }

    /** Stays silent and invisible until the user says "Johnny". */
    private fun rest() {
        if (closed || busy) return
        if (owner.paused) {
            // Keep the mic off, but recheck in case the closing event was missed.
            owner.observe()
            scheduleListening(1_000)
            return
        }
        if (isSpeaking()) {
            scheduleListening(200)
            return
        }
        if (followUp) {
            followUp = false
            listenForCommand()
            return
        }
        main.removeCallbacks(listenAgain)
        speech?.destroy()
        speech = null
        owner.setAwake(false)
        if (micOff) {
            button.show(SkydiveFloatingButton.Mode.OFF)
            return
        }
        button.show(SkydiveFloatingButton.Mode.READY)
        wakeWord.start()
    }

    private fun toggleMic() {
        if (closed || owner.paused) return
        if (micOff) {
            micOff = false
            rest()
        } else turnMicOff()
    }

    private fun talkNow() {
        if (closed || owner.paused) return
        micOff = false
        wakeUp()
    }

    private fun turnMicOff() {
        if (closed || busy || micOff) return
        micOff = true
        followUp = false
        wakeWord.stop()
        speech?.destroy()
        speech = null
        tts?.stop()
        speechFinished(pendingUtterance)
        owner.hideBanner()
        rest()
    }

    private fun wakeUp() {
        if (closed || busy || owner.paused) return
        wakeWord.stop()
        button.show(SkydiveFloatingButton.Mode.HEARING)
        tts?.stop()
        speechFinished(pendingUtterance)
        owner.setAwake(true)
        owner.showBanner("చెప్పండి బాస్…")
        listenForCommand()
    }

    /** Hears one command. Runs only after the wake word, a tap or a question from Joy. */
    private fun listenForCommand() {
        if (closed || busy || owner.paused) return
        if (owner.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            owner.showBanner("Allow mic in Joyride, or use Type task")
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(owner)) {
            owner.showBanner("Speech recognition unavailable on device")
            return
        }
        main.removeCallbacks(listenAgain)
        speech?.destroy()
        val recognizer = SpeechRecognizer.createSpeechRecognizer(owner)
        speech = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onError(error: Int) {
                if (closed || !voiceLoop) return
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    owner.showBanner("Microphone permission required for voice")
                    return
                }
                if (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                    error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
                ) {
                    if (recognitionLanguage != null) {
                        recognitionLanguage = null
                        main.postDelayed({ listenForCommand() }, 300)
                        return
                    }
                    owner.showBanner("Speech recognition unavailable — try Type task")
                    return
                }
                // Nothing was said, so go back to waiting without a word.
                owner.hideBanner()
                scheduleListening(200)
            }
            override fun onResults(results: Bundle?) {
                val spoken = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                if (closed || busy) return
                if (spoken.isEmpty() || isSpeaking() || isOwnEcho(spoken)) {
                    owner.hideBanner()
                    scheduleListening(200)
                    return
                }
                if (spoken.equals("stop", ignoreCase = true) || spoken.equals("cancel", ignoreCase = true)) {
                    main.post { owner.end("Stopped by voice") }
                    return
                }
                launchTask(spoken)
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            recognitionLanguage?.let { language ->
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
                    putStringArrayListExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES,
                        arrayListOf("te-IN", "en-IN"),
                    )
                }
            }
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1400L)
        }
        runCatching { recognizer.startListening(intent) }.onFailure {
            owner.showBanner("Mic error — try again")
        }
    }

    private fun appendConversationTurn(role: String, text: String) {
        val clipped = text.trim().take(280)
        if (clipped.isEmpty()) return
        conversationHistory.addLast(role to clipped)
        while (conversationHistory.size > MAX_CONVERSATION_MESSAGES) {
            conversationHistory.removeFirst()
        }
    }

    private fun conversationHistoryJson(): JSONArray = JSONArray().apply {
        for ((role, text) in conversationHistory) {
            put(JSONObject().put("role", role).put("text", text))
        }
    }

    private suspend fun executeGoal(task: String) {
        busy = true
        lastFailureReason = null
        lastSpokenLen = 0
        history.clear()
        var lastError = ""
        try {
            if (initialTask.isNotEmpty()) delay(100)
            val intentInit = callKernel(
                "classifyIntent",
                JSONObject().put("config", activeConfig).put(
                    "observation",
                    JSONObject().put("task", task).put("step", 1),
                ),
            )
            if (intentInit.optString("intent") == "conversation") {
                runConversationTurn(task)
                return
            }

            val taskId = "tsk_${++taskCounter}"
            var taskState = callKernel(
                "initTaskState",
                JSONObject().put("task", task).put("taskId", taskId),
            )
            val isOffline = activeConfig.optString("providerId") == "offline_demo"
            val maxSteps = if (isOffline) (taskState.optInt("total_steps", 1) * 3).coerceIn(2, 16) else 16
            var repairAttempts = 0

            // Wait briefly on step 1 for GLOBAL_ACTION_HOME transition so we don't snapshot Joyride's closing window.
            val homeDeadline = System.currentTimeMillis() + 500L
            while (!closed && System.currentTimeMillis() < homeDeadline) {
                val fg = currentForegroundPackage()
                if (fg.isNotEmpty() && fg != owner.packageName) break
                delay(75)
            }

            for (step in 1..maxSteps) {
                if (closed || !currentCoroutineContext().isActive) break
                val stStatus = taskState.optString("execution_status")
                if (stStatus == "COMPLETED" || stStatus == "FAILED" || stStatus == "CANCELLED") break

                val preObs = captureObservation(
                    task = task,
                    step = taskState.optInt("current_step", step),
                    lastError = lastError,
                    includeScreenTree = true,
                    includeImage = false,
                    isConversation = false,
                    taskState = taskState,
                )
                lastError = ""
                var prepared = callKernel(
                    "prepareStep",
                    JSONObject().put("config", activeConfig).put("observation", preObs),
                )
                if (prepared.optString("mode") == "guarded_error") {
                    val reason = prepared.optString("reason", "Action blocked by execution guard")
                    lastFailureReason = reason
                    Log.w("Joyride", "Execution guard blocked: ${prepared.optString("code")} - $reason")
                    owner.showBanner(reason.take(140))
                    speak("Task stopped. $reason")
                    break
                }

                // Capture compressed screenshot once ONLY if AI vision step requires visual context.
                var activeObs = preObs
                if (prepared.optString("mode") != "steps" && prepared.optBoolean("visionEnabled", false)) {
                    val img = captureScreenBase64(captureSize.first, captureSize.second)
                    if (img.isNotEmpty()) {
                        activeObs = JSONObject(preObs.toString()).put("screenshotBase64", img)
                        prepared = callKernel(
                            "prepareStep",
                            JSONObject().put("config", activeConfig).put("observation", activeObs),
                        )
                    }
                }

                var responseObj = when (prepared.getString("mode")) {
                    "steps" -> {
                        prepared.optJSONObject("taskState")?.let { taskState = it }
                        prepared.getJSONObject("result").also { res ->
                            if (prepared.has("action")) res.put("_action", prepared.getJSONObject("action"))
                            res.put("_alreadySatisfied", prepared.optBoolean("alreadySatisfied", false))
                        }
                    }
                    "http" -> {
                        val rawBody = postHttpWithModelFallback(prepared.getJSONObject("request"), activeObs, false)
                        callKernel(
                            "processResponse",
                            JSONObject()
                                .put("config", activeConfig)
                                .put("rawPayload", rawBody)
                                .put("observation", activeObs),
                        ).also { it.optJSONObject("taskState")?.let { ts -> taskState = ts } }
                    }
                    "gemini_live" -> {
                        val rawLive = queryGeminiLiveWithFallback(prepared.getJSONObject("live"), activeObs)
                        callKernel(
                            "processResponse",
                            JSONObject()
                                .put("config", activeConfig)
                                .put("rawPayload", rawLive)
                                .put("observation", activeObs),
                        ).also { it.optJSONObject("taskState")?.let { ts -> taskState = ts } }
                    }
                    else -> error("Unsupported runner mode")
                }

                // Controlled 1-shot regeneration if the model emitted an invalid/missing-type/out-of-bounds action.
                if (!responseObj.optBoolean("valid", true)) {
                    val code = responseObj.optString("errorCode", "INVALID_ACTION")
                    val errMsg = responseObj.optString("errorMessage", "Invalid action payload")
                    val payloadStruct = responseObj.optString("payloadSummary", "{}")
                    Log.w("Joyride", "Action validation failed ($code): $errMsg | struct=$payloadStruct")
                    if (repairAttempts < MAX_ACTION_REPAIRS && !closed) {
                        repairAttempts++
                        val repairObs = JSONObject(activeObs.toString())
                            .put("lastError", responseObj.optString("repairInstruction", errMsg))
                            .put("forceDeviceMode", true)
                        val repairPrep = callKernel(
                            "prepareStep",
                            JSONObject().put("config", activeConfig).put("observation", repairObs),
                        )
                        val repairRaw = when (repairPrep.optString("mode")) {
                            "http" -> postHttpWithModelFallback(repairPrep.getJSONObject("request"), repairObs, false)
                            "gemini_live" -> queryGeminiLiveWithFallback(repairPrep.getJSONObject("live"), repairObs)
                            else -> null
                        }
                        if (repairRaw != null) {
                            responseObj = callKernel(
                                "processResponse",
                                JSONObject()
                                    .put("config", activeConfig)
                                    .put("rawPayload", repairRaw)
                                    .put("observation", repairObs),
                            ).also { it.optJSONObject("taskState")?.let { ts -> taskState = ts } }
                        }
                    }
                }

                if (!responseObj.optBoolean("valid", true)) {
                    val errMsg = responseObj.optString("errorMessage", "Invalid action payload")
                    error("$errMsg (regeneration rejected)")
                }
                repairAttempts = 0

                val confirmObj = responseObj.optJSONObject("requiresConfirm")
                if (confirmObj != null) {
                    val reason = confirmObj.optString("reason", "Allow this action?")
                    val approved = confirmOverlay.ask(reason)
                    if (!approved) {
                        speak("Cancelled.")
                        break
                    }
                }

                val say = responseObj.optString("say").trim()
                val label = responseObj.optString("label").trim()
                val steps = responseObj.optJSONArray("steps") ?: JSONArray()
                val canonicalAction = responseObj.optJSONObject("_action")
                    ?: responseObj.optJSONObject("action")
                    ?: prepared.optJSONObject("action")
                val alreadySatisfied = responseObj.optBoolean("_alreadySatisfied", false) ||
                    responseObj.optBoolean("alreadySatisfied", false)

                var lastOutcome: StepExecOutcome? = null
                if (alreadySatisfied) {
                    lastOutcome = StepExecOutcome(ok = true, alreadySatisfied = true, message = "Already verified")
                } else {
                    for (i in 0 until steps.length()) {
                        if (closed || !currentCoroutineContext().isActive) break
                        val stepJson = steps.getJSONObject(i)
                        val outcome = runStep(stepJson)
                        if (stepJson.optString("kind") !in setOf("announce", "wait")) {
                            lastOutcome = outcome
                        }
                        if (!outcome.ok || outcome.ambiguousCandidates.isNotEmpty() || outcome.timedOut) {
                            lastError = outcome.message
                            break
                        }
                    }
                }

                if (canonicalAction != null && lastOutcome != null) {
                    val afterObs = captureObservation(
                        task = task,
                        step = taskState.optInt("current_step", step),
                        lastError = "",
                        includeScreenTree = true,
                        includeImage = false,
                        isConversation = false,
                    )
                    val verifyPayload = JSONObject()
                        .put("taskState", taskState)
                        .put("action", canonicalAction)
                        .put(
                            "execOutcome",
                            JSONObject()
                                .put("ok", lastOutcome.ok)
                                .put("timedOut", lastOutcome.timedOut)
                                .put("committed", lastOutcome.committed)
                                .put("confirmedDispatched", lastOutcome.confirmedDispatched)
                                .put("alreadySatisfied", lastOutcome.alreadySatisfied)
                                .put("launchedPackage", lastOutcome.launchedPackage)
                                .put("launchedLabel", lastOutcome.launchedLabel)
                                .put("ambiguousCandidates", JSONArray(lastOutcome.ambiguousCandidates))
                                .put("message", lastOutcome.message)
                                .put("aiDone", responseObj.optBoolean("done", false))
                                .put("cancelled", closed),
                        )
                        .put("beforeObs", activeObs)
                        .put("afterObs", afterObs)

                    val verifiedRes = callKernel("verifyStep", verifyPayload)
                    taskState = verifiedRes.getJSONObject("taskState")
                    val vOutcome = verifiedRes.getJSONObject("outcome")
                    val vStatus = vOutcome.optString("status")
                    val verifiedOk = vOutcome.optBoolean("verified", false)
                    val canRetry = vOutcome.optBoolean("canRetry", false)
                    val reason = vOutcome.optString("reason")

                    if (!verifiedOk) {
                        if (vStatus == "FAILED" || !canRetry) {
                            lastFailureReason = reason.ifEmpty { "Step verification failed" }
                            owner.showBanner(lastFailureReason!!.take(140))
                            speak(if (vOutcome.optBoolean("needsClarification")) reason else "Could not complete step: $reason")
                            break
                        }
                        lastError = reason
                        delay(180)
                        continue
                    }
                    if (vOutcome.optBoolean("taskDone", false)) {
                        if (say.isNotEmpty()) {
                            lastSpokenLen = say.length
                            speak(say)
                        }
                        break
                    }
                } else {
                    if (lastError.isEmpty() && responseObj.optBoolean("done", false)) {
                        if (say.isNotEmpty()) {
                            lastSpokenLen = say.length
                            speak(say)
                        }
                        break
                    }
                }

                if (label.isNotEmpty()) history.add(label)
                if (say.isNotEmpty() && lastOutcome?.ok != false) {
                    lastSpokenLen = say.length
                    speak(say)
                }
                delay(120)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val (bannerMsg, spokenMsg) = describeError(e)
            lastFailureReason = bannerMsg
            Log.w("Joyride", "Step failed: ${e.javaClass.simpleName}: $bannerMsg")
            owner.showBanner(bannerMsg.take(140))
            speak(spokenMsg)
        } finally {
            busy = false
        }
    }

    private suspend fun runConversationTurn(task: String) {
        val obs = captureObservation(
            task = task,
            step = 1,
            lastError = "",
            includeScreenTree = false,
            includeImage = false,
            isConversation = true,
        )
        val prep = callKernel("prepareStep", JSONObject().put("config", activeConfig).put("observation", obs))
        val rawBody = postHttpWithModelFallback(prep.getJSONObject("request"), obs, isConversation = true)
        val res = callKernel(
            "processResponse",
            JSONObject().put("config", activeConfig).put("rawPayload", rawBody).put("observation", obs),
        )
        val say = res.optString("say").trim()
        if (say.isNotEmpty()) {
            appendConversationTurn("user", task)
            appendConversationTurn("assistant", say)
            lastSpokenLen = say.length
            speak(say)
        }
    }

    private fun describeError(e: Exception): Pair<String, String> {
        val raw = providerStore.redactSecrets(e.message ?: e.javaClass.simpleName)
        return when {
            e is FinanceBlockedException ->
                "పేమెంట్, బ్యాంక్ యాప్స్ నేను తెరవను" to "పేమెంట్, బ్యాంక్ యాప్స్ నేను తెరవను"
            e is SocketTimeoutException || raw.contains("timeout", ignoreCase = true) || raw.contains("timed out", ignoreCase = true) ->
                "AI నుంచి జవాబు రాలేదు. ఇంటర్నెట్ చూడండి" to "జవాబు రాలేదు. ఇంటర్నెట్ చూడండి."
            e is UnknownHostException || e is ConnectException ->
                "ఇంటర్నెట్ లేదు" to "ఇంటర్నెట్ లేదు."
            e is HttpStatusException && (e.status == 401 || e.status == 403) ->
                "API key పనిచేయట్లేదు (${e.status}). సెట్టింగ్స్‌లో చూడండి" to "ఏపీఐ కీ పనిచేయట్లేదు."
            e is HttpStatusException && e.status == 429 ->
                "ఫ్రీ లిమిట్ అయిపోయింది. కొంచెం ఆగి అడగండి" to "ఫ్రీ లిమిట్ అయిపోయింది. కొంచెం ఆగి అడగండి."
            else -> raw.ifBlank { "Request failed" } to "ఈ పని కాలేదు."
        }
    }

    private suspend fun captureObservation(
        task: String,
        step: Int,
        lastError: String,
        includeScreenTree: Boolean = true,
        includeImage: Boolean = true,
        isConversation: Boolean = false,
        taskState: JSONObject? = null,
    ): JSONObject {
        if (includeScreenTree) ensureNotPaused()
        val cw = captureSize.first
        val ch = captureSize.second
        val pid = activeConfig.optString("providerId")
        val jpegB64 = if (includeScreenTree && includeImage && pid != "offline_demo" && pid != "deepseek") {
            captureScreenBase64(cw, ch)
        } else ""
        val (pkg, elements) = if (includeScreenTree) {
            withContext(Dispatchers.Main) {
                val screen = owner.currentScreenBounds()
                AccessibilityTree.snapshot(ax, owner.packageName, screen, cw, ch)
            }
        } else "" to JSONArray()
        return JSONObject()
            .put("task", task)
            .put("step", step)
            .put("screenWidth", cw)
            .put("screenHeight", ch)
            .put("foregroundPackage", pkg)
            .put("screenshotBase64", jpegB64)
            .put("elements", elements)
            .put("lastError", lastError)
            .put("conversation", isConversation)
            .put("conversationHistory", conversationHistoryJson())
            .put("history", JSONArray(history.takeLast(5)))
            .apply { if (taskState != null) put("taskState", taskState) }
    }

    private suspend fun captureScreenBase64(targetW: Int, targetH: Int): String {
        ensureNotPaused()
        val image = captureScreenImage(targetW, targetH)
        // The app may have opened while the picture was being taken.
        ensureNotPaused()
        return image
    }

    private suspend fun captureScreenImage(targetW: Int, targetH: Int): String {
        val imgW = (targetW / 2).coerceAtLeast(270)
        val imgH = (targetH / 2).coerceAtLeast(480)
        val (firstImg, firstErr) = withTimeoutOrNull(3_000L) { takeScreenshotOnce(imgW, imgH) } ?: ("" to null)
        if (firstErr == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT && !closed) {
            delay(360)
            return withTimeoutOrNull(3_000L) { takeScreenshotOnce(imgW, imgH).first }.orEmpty()
        }
        return firstImg
    }

    private suspend fun takeScreenshotOnce(targetW: Int, targetH: Int): Pair<String, Int?> =
        suspendCancellableCoroutine { cont ->
            ax.takeScreenshot(
                Display.DEFAULT_DISPLAY,
                owner.mainExecutor,
                object : AccessibilityService.TakeScreenshotCallback {
                    override fun onSuccess(screenshot: AccessibilityService.ScreenshotResult) {
                        val b64 = try {
                            screenshot.hardwareBuffer.use { hw ->
                                val raw = Bitmap.wrapHardwareBuffer(hw, screenshot.colorSpace)
                                    ?: return@use ""
                                try {
                                    val soft = if (raw.config == Bitmap.Config.HARDWARE) {
                                        raw.copy(Bitmap.Config.ARGB_8888, false)
                                    } else raw
                                    val scaled = if (soft.width != targetW || soft.height != targetH) {
                                        Bitmap.createScaledBitmap(soft, targetW, targetH, true)
                                    } else soft
                                    val baos = ByteArrayOutputStream()
                                    scaled.compress(Bitmap.CompressFormat.JPEG, 45, baos)
                                    if (scaled !== soft) scaled.recycle()
                                    if (soft !== raw) soft.recycle()
                                    Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                                } finally {
                                    raw.recycle()
                                }
                            }
                        } catch (_: Exception) {
                            ""
                        }
                        if (cont.isActive) cont.resume(b64 to null)
                    }

                    override fun onFailure(errorCode: Int) {
                        if (cont.isActive) cont.resume("" to errorCode)
                    }
                },
            )
        }

    private fun isModelDeprecatedOrOverloaded(status: Int, body: String): Boolean {
        if (status in listOf(404, 410, 429, 500, 502, 503, 504)) return true
        if (status != 400) return false
        val l = body.lowercase()
        return listOf("no longer available", "not found", "not supported", "deprecated", "does not exist", "unknown model", "high demand", "overloaded")
            .any { l.contains(it) }
    }

    private suspend fun discoverCandidateModels(providerId: String, allowNetwork: Boolean = false): List<String> = withContext(Dispatchers.IO) {
        val presets = ProviderConfig.spec(providerId).presets
        val untriedPresets = (presets + cachedLiveModels.orEmpty()).filter { m ->
            m !in failedModels && m.removePrefix("models/") !in failedModels
        }.distinct()
        if (!allowNetwork && untriedPresets.isNotEmpty()) {
            return@withContext untriedPresets.take(4)
        }
        val base = activeConfig.optString("baseUrl")
        val key = activeConfig.optString("apiKey")
        val live = cachedLiveModels ?: runCatching { ProviderConfig.fetchLiveModels(providerId, base, key) }
            .getOrDefault(emptyList())
            .also { if (it.isNotEmpty()) cachedLiveModels = it }
        (untriedPresets + live).filter { m ->
            m !in failedModels && m.removePrefix("models/") !in failedModels
        }.distinct().take(5)
    }

    private fun stripRejectedOptionalFields(req: JSONObject, body: String): JSONObject? {
        val lower = body.lowercase()
        val copy = JSONObject(req.toString())
        val reqBody = copy.optJSONObject("body") ?: return null
        var changed = false
        if (lower.contains("thinking") && reqBody.optJSONObject("generationConfig")?.has("thinkingConfig") == true) {
            reqBody.getJSONObject("generationConfig").remove("thinkingConfig")
            changed = true
        }
        if ((lower.contains("response_format") || lower.contains("json_object")) && reqBody.has("response_format")) {
            reqBody.remove("response_format")
            changed = true
        }
        return if (changed) copy else null
    }

    private fun isPermanentModelError(err: HttpStatusException): Boolean {
        if (err.status == 404 || err.status == 410) return true
        if (err.status != 400) return false
        val l = err.body.lowercase()
        return listOf("no longer available", "not found", "deprecated", "does not exist", "unknown model").any { l.contains(it) }
    }

    private suspend fun postHttpWithModelFallback(initialReq: JSONObject, obs: JSONObject, isConversation: Boolean): String {
        return try {
            postHttpWithOptionalFieldRetry(initialReq, isConversation)
        } catch (firstErr: Exception) {
            val shouldFallback = when (firstErr) {
                is HttpStatusException -> isModelDeprecatedOrOverloaded(firstErr.status, firstErr.body)
                is SocketTimeoutException -> true
                else -> false
            }
            if (!shouldFallback) throw firstErr
            val permanentChange = firstErr is HttpStatusException && isPermanentModelError(firstErr)
            val pid = activeConfig.optString("providerId")
            val cur = activeConfig.optString("model")
            failedModels += cur
            failedModels += cur.removePrefix("models/")

            var lastErr: Exception = firstErr
            val fastCandidates = discoverCandidateModels(pid, allowNetwork = false)
            val allCandidates = fastCandidates.ifEmpty { discoverCandidateModels(pid, allowNetwork = true) }
            for (candidate in allCandidates) {
                if (closed) break
                activeConfig.put("model", candidate)
                                val retryPrepared = callKernel(
                    "prepareStep",
                    JSONObject().put("config", activeConfig).put("observation", obs),
                )
                if (retryPrepared.optString("mode") != "http") continue
                try {
                    val body = postHttpWithOptionalFieldRetry(retryPrepared.getJSONObject("request"), isConversation)
                    if (permanentChange) providerStore.setModel(pid, candidate)
                    return body
                } catch (err: HttpStatusException) {
                    if (!isModelDeprecatedOrOverloaded(err.status, err.body)) throw err
                    failedModels += candidate
                    failedModels += candidate.removePrefix("models/")
                    lastErr = err
                } catch (err: SocketTimeoutException) {
                    failedModels += candidate
                    lastErr = err
                }
            }
            // If all presets failed with 404/overloaded, try live model discovery once as last resort.
            if (fastCandidates.isNotEmpty() && cachedLiveModels == null) {
                for (candidate in discoverCandidateModels(pid, allowNetwork = true)) {
                    if (closed) break
                    activeConfig.put("model", candidate)
                    val retryPrepared = callKernel(
                        "prepareStep",
                        JSONObject().put("config", activeConfig).put("observation", obs),
                    )
                    if (retryPrepared.optString("mode") != "http") continue
                    try {
                        val body = postHttpWithOptionalFieldRetry(retryPrepared.getJSONObject("request"), isConversation)
                        if (permanentChange) providerStore.setModel(pid, candidate)
                        return body
                    } catch (err: HttpStatusException) {
                        if (!isModelDeprecatedOrOverloaded(err.status, err.body)) throw err
                        failedModels += candidate
                        lastErr = err
                    } catch (err: SocketTimeoutException) {
                        failedModels += candidate
                        lastErr = err
                    }
                }
            }
            activeConfig.put("model", cur)
            throw lastErr
        }
    }

    private suspend fun postHttpWithOptionalFieldRetry(req: JSONObject, isConversation: Boolean): String {
        return try {
            postHttpWithTransientRetry(req, isConversation)
        } catch (err: HttpStatusException) {
            val patched = if (err.status == 400) stripRejectedOptionalFields(req, err.body) else null
            if (patched != null) postHttpWithTransientRetry(patched, isConversation) else throw err
        }
    }

    private suspend fun postHttpWithTransientRetry(req: JSONObject, isConversation: Boolean): String {
        return try {
            postHttp(req)
        } catch (e: EOFException) {
            if (closed) throw e
            postHttp(req, forceClose = true)
        }
    }

    private suspend fun queryGeminiLiveWithFallback(initialLive: JSONObject, obs: JSONObject): String {
        if (liveReady) return queryGeminiLive(initialLive, obs)
        return try {
            queryGeminiLive(initialLive, obs)
        } catch (firstErr: Exception) {
            if (closed || liveReady) throw firstErr
            val cur = activeConfig.optString("model")
            failedModels += cur
            var lastErr: Exception = firstErr
            for (candidate in discoverCandidateModels("gemini_live").take(3)) {
                if (closed) break
                activeConfig.put("model", candidate)
                val retryPrepared = callKernel(
                    "prepareStep",
                    JSONObject().put("config", activeConfig).put("observation", obs),
                )
                if (retryPrepared.optString("mode") != "gemini_live") continue
                runCatching { liveSocket?.close() }
                liveSocket = null
                liveReady = false
                try {
                    val out = queryGeminiLive(retryPrepared.getJSONObject("live"), obs)
                    ProviderConfig(owner).setModel("gemini_live", candidate)
                    return out
                } catch (err: Exception) {
                    failedModels += candidate
                    lastErr = err
                }
            }
            // Fall back cleanly to Gemini REST API with the same key if Live WebSocket rejects TEXT/session.
            val restConfig = JSONObject(activeConfig.toString())
                .put("providerId", "gemini")
                .put("model", ProviderConfig.spec("gemini").defaultModel)
                .put("baseUrl", ProviderConfig.spec("gemini").baseUrl)
            val restPrep = callKernel("prepareStep", JSONObject().put("config", restConfig).put("observation", obs))
            if (restPrep.optString("mode") == "http") {
                activeConfig.put("providerId", "gemini")
                    .put("model", restConfig.getString("model"))
                    .put("baseUrl", restConfig.getString("baseUrl"))
                return postHttpWithModelFallback(restPrep.getJSONObject("request"), obs, false)
            }
            activeConfig.put("model", cur)
            throw lastErr
        }
    }

    // Guard against AOSP org.json.JSONObject returning literal "null" when a key maps to JSONObject.NULL.
    private fun JSONObject.nonNullString(key: String): String =
        if (isNull(key)) "" else optString(key, "")

    private fun extractSseDelta(rawJson: String): String {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return ""
        // Gemini SSE format
        val parts = obj.optJSONArray("candidates")?.optJSONObject(0)
            ?.optJSONObject("content")?.optJSONArray("parts")
        if (parts != null) {
            return buildString {
                for (i in 0 until parts.length()) {
                    val p = parts.optJSONObject(i) ?: continue
                    if (!p.optBoolean("thought", false)) append(p.nonNullString("text"))
                }
            }
        }
        // Anthropic SSE format
        if (obj.nonNullString("type") == "content_block_delta") {
            val d = obj.optJSONObject("delta")
            if (d?.nonNullString("type") == "text_delta") return d.nonNullString("text")
        }
        // OpenAI / OpenRouter / Groq / DeepSeek / Ollama SSE format
        val choice = obj.optJSONArray("choices")?.optJSONObject(0)
        val deltaText = choice?.optJSONObject("delta")?.nonNullString("content").orEmpty()
        if (deltaText.isNotEmpty()) return deltaText
        return choice?.optJSONObject("message")?.nonNullString("content").orEmpty()
    }

    private suspend fun postHttp(
        req: JSONObject,
        forceClose: Boolean = false,
    ): String = withContext(Dispatchers.IO) {
        val t0 = System.nanoTime()
        val url = URL(req.getString("url"))
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = req.optString("method", "POST")
            connectTimeout = 8_000
            readTimeout = 20_000
            doOutput = true
            useCaches = false
            if (forceClose) setRequestProperty("Connection", "close")
            val headers = req.optJSONObject("headers")
            if (headers != null) {
                for (k in headers.keys()) {
                    val v = headers.optString(k).trim()
                    if (v.isEmpty()) continue
                    if (k.equals("Authorization", ignoreCase = true) && v.equals("Bearer", ignoreCase = true)) continue
                    setRequestProperty(k, v)
                }
            }
        }
        try {
            val bytes = req.getJSONObject("body").toString().toByteArray(Charsets.UTF_8)
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val contentType = conn.contentType.orEmpty().lowercase()
            if (status !in 200..299) {
                val errBody = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                throw HttpStatusException(status, errBody, "HTTP $status: ${errBody.take(180)}")
            }
            if (req.optBoolean("stream", false) || contentType.contains("text/event-stream")) {
                val acc = StringBuilder()
                val rawFallback = StringBuilder()
                var sseErrorPayload: String? = null
                var sawSse = contentType.contains("text/event-stream")
                var ttftMs = -1L
                stream?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                    while (!closed) {
                        val line = reader.readLine() ?: break
                        if (!sawSse) {
                            if (line.startsWith("data:") || line.startsWith("event:")) {
                                sawSse = true
                            } else {
                                if (line.isNotBlank()) rawFallback.append(line).append('\n')
                                continue
                            }
                        }
                        if (!line.startsWith("data:")) continue
                        val payload = line.removePrefix("data:").trim()
                        if (payload.isEmpty() || payload == "[DONE]") continue
                        val delta = extractSseDelta(payload)
                        if (delta.isNotEmpty()) {
                            if (ttftMs < 0L) ttftMs = (System.nanoTime() - t0) / 1_000_000L
                            acc.append(delta)
                        } else if (payload.contains("\"error\"")) {
                            val parsedErr = runCatching { JSONObject(payload) }.getOrNull()
                            if (parsedErr != null && !parsedErr.isNull("error")) sseErrorPayload = payload
                        }
                    }
                }
                val totalMs = (System.nanoTime() - t0) / 1_000_000L
                Log.i("Joyride", "API stream: ttft=${if (ttftMs < 0) totalMs else ttftMs}ms total=${totalMs}ms")
                if (acc.isEmpty() && sseErrorPayload != null) {
                    val errPayload = sseErrorPayload!!
                    val errCode = runCatching { JSONObject(errPayload).optJSONObject("error")?.optInt("code", 0) ?: 0 }.getOrDefault(0)
                    if (errCode >= 400) throw HttpStatusException(errCode, errPayload, "HTTP $errCode: ${errPayload.take(180)}")
                    errPayload
                } else if (!sawSse && rawFallback.isNotEmpty()) rawFallback.toString()
                else JSONObject().put("streamedText", acc.toString()).toString()
            } else {
                val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val totalMs = (System.nanoTime() - t0) / 1_000_000L
                Log.i("Joyride", "API buffered: total=${totalMs}ms")
                body
            }
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun queryGeminiLive(live: JSONObject, obs: JSONObject): String = withContext(Dispatchers.IO) {
        val sock = liveSocket ?: GeminiLiveSocket().also { s ->
            try {
                val hObj = live.getJSONObject("headers")
                val headers = buildMap { for (k in hObj.keys()) put(k, hObj.getString(k)) }
                s.connect(live.getString("url"), headers)
                s.sendText(live.getJSONObject("setupMessage").toString())
                // Consume setupComplete ack.
                val ack = s.readJsonMessage() ?: error(s.closeReason ?: "Gemini Live closed during setup")
                if (ack.has("error")) error(ack.optJSONObject("error")?.nonNullString("message")?.ifEmpty { null } ?: "Gemini Live setup rejected")
                liveSocket = s
                liveReady = true
            } catch (e: Throwable) {
                runCatching { s.close() }
                throw e
            }
        }
        if (!liveReady) error("Gemini Live not ready")

        val parts = JSONArray()
        val img = obs.optString("screenshotBase64")
        if (img.isNotEmpty()) {
            parts.put(JSONObject().put("inlineData", JSONObject().put("mimeType", "image/jpeg").put("data", img)))
        }
        val prompt = buildString {
            append("Goal: ").append(obs.getString("task")).append("\nStep: ").append(obs.getInt("step"))
            append("\nElements:\n").append(obs.getJSONArray("elements").toString().take(3500))
        }
        parts.put(JSONObject().put("text", prompt))
        val msg = JSONObject().put(
            "clientContent",
            JSONObject()
                .put("turns", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
                .put("turnComplete", true),
        )
        sock.sendText(msg.toString())

        val collected = StringBuilder()
        while (!closed) {
            val frame = sock.readJsonMessage() ?: error(sock.closeReason ?: "Gemini Live connection closed")
            val server = frame.optJSONObject("serverContent") ?: continue
            val modelTurn = server.optJSONObject("modelTurn")
            val mParts = modelTurn?.optJSONArray("parts")
            if (mParts != null) {
                for (i in 0 until mParts.length()) {
                    val t = mParts.getJSONObject(i).nonNullString("text")
                    if (t.isNotEmpty()) collected.append(t)
                }
            }
            if (server.optBoolean("turnComplete", false)) break
        }
        JSONObject().put(
            "serverContent",
            JSONObject().put(
                "modelTurn",
                JSONObject().put("parts", JSONArray().put(JSONObject().put("text", collected.toString()))),
            ),
        ).toString()
    }

    private suspend fun runStep(step: JSONObject): StepExecOutcome {
        val kind = step.getString("kind")
        return when (kind) {
            "announce" -> {
                StepExecOutcome(ok = true)
            }
            "wait" -> {
                delay(step.optLong("ms", 350L))
                StepExecOutcome(ok = true)
            }
            "open_app" -> {
                val query = step.getString("app")
                when (val launched = openInstalledApp(query)) {
                    is LaunchOutcome.AlreadyForeground ->
                        StepExecOutcome(ok = true, alreadySatisfied = true, launchedPackage = launched.pkg, launchedLabel = launched.label, message = "${launched.label} already open")
                    is LaunchOutcome.Launched -> {
                        if (launched.verified) {
                            StepExecOutcome(ok = true, launchedPackage = launched.pkg, launchedLabel = launched.label, message = "Opened ${launched.label}")
                        } else {
                            StepExecOutcome(ok = false, timedOut = true, launchedPackage = launched.pkg, launchedLabel = launched.label, message = "${launched.label} timed out opening")
                        }
                    }
                    is LaunchOutcome.Ambiguous ->
                        StepExecOutcome(ok = false, ambiguousCandidates = launched.candidates, message = "Multiple apps match $query")
                    is LaunchOutcome.NotFound ->
                        StepExecOutcome(ok = false, message = "App not found: $query")
                }
            }
            "close_app" -> closeApp(step.optString("app"))
            "ink", "ink_text", "clear_ink" -> {
                val params = if (kind == "clear_ink") JSONObject().put("clear", true) else step
                val res = dispatchDirect("skydive_ink", params)
                if (res == true) StepExecOutcome(ok = true) else StepExecOutcome(ok = false, timedOut = res == null, message = "Ink skipped")
            }
            "click" -> {
                val res = dispatchDirect(
                    "click",
                    JSONObject()
                        .put("x", step.getInt("x"))
                        .put("y", step.getInt("y"))
                        .put("mouse_button", if (step.optString("button") == "right") "right" else "left"),
                )
                if (step.optInt("count", 1) == 2 && res == true) {
                    delay(50)
                    dispatchDirect("click", JSONObject().put("x", step.getInt("x")).put("y", step.getInt("y")).put("mouse_button", "left"))
                }
                delay(110)
                when (res) {
                    true -> StepExecOutcome(ok = true, confirmedDispatched = true)
                    null -> StepExecOutcome(ok = false, timedOut = true, message = "Click timed out")
                    else -> StepExecOutcome(ok = false, message = "Click rejected")
                }
            }
            "drag" -> {
                val res = dispatchDirect(
                    "drag",
                    JSONObject()
                        .put("from_x", step.getInt("from_x"))
                        .put("from_y", step.getInt("from_y"))
                        .put("to_x", step.getInt("to_x"))
                        .put("to_y", step.getInt("to_y")),
                )
                delay(120)
                StepExecOutcome(ok = res == true, timedOut = res == null, message = if (res == true) "" else "Drag failed")
            }
            "scroll" -> {
                val dx = step.optInt("dx", 0)
                val dy = step.optInt("dy", 380)
                val cw = captureSize.first
                val ch = captureSize.second
                val sx = (cw / 2).coerceIn(10, cw - 10)
                val sy = (ch / 2).coerceIn(10, ch - 10)
                val toY = (sy - dy).coerceIn(10, ch - 10)
                val toX = (sx - dx).coerceIn(10, cw - 10)
                val res = dispatchDirect(
                    "drag",
                    JSONObject().put("from_x", sx).put("from_y", sy).put("to_x", toX).put("to_y", toY),
                )
                delay(120)
                StepExecOutcome(ok = res == true, timedOut = res == null, message = if (res == true) "" else "Scroll failed")
            }
            "type_text" -> {
                val res = dispatchDirect("type_text", JSONObject().put("text", step.getString("text")))
                delay(140)
                when (res) {
                    true -> StepExecOutcome(ok = true, committed = true)
                    null -> StepExecOutcome(ok = false, timedOut = true, message = "Typing timed out")
                    else -> StepExecOutcome(ok = false, message = "No editable text field focused")
                }
            }
            "press_key" -> {
                val k = step.getString("key").lowercase()
                val res: Boolean? = when (k) {
                    "home" -> withContext(Dispatchers.Main) { ax.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME) }
                    "recents" -> withContext(Dispatchers.Main) { ax.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS) }
                    else -> dispatchDirect("press_key", JSONObject().put("key", k))
                }
                delay(120)
                StepExecOutcome(ok = res == true, timedOut = res == null, confirmedDispatched = res == true, message = if (res == true) "" else "Key press failed ($k)")
            }
            else -> StepExecOutcome(ok = false, message = "Unsupported step: $kind")
        }
    }

    private suspend fun dispatchDirect(method: String, params: JSONObject): Boolean? =
        withTimeoutOrNull(2_500L) {
            suspendCancellableCoroutine { cont ->
                main.post {
                    if (closed) {
                        if (cont.isActive) cont.resume(false)
                        return@post
                    }
                    owner.dispatchUnchecked(method, params) { ok ->
                        if (cont.isActive) cont.resume(ok)
                    }
                }
            }
        }

    private suspend fun currentForegroundPackage(): String = withContext(Dispatchers.Main) {
        val win = ax.windows.firstOrNull { it.isFocused && it.type != AccessibilityWindowInfo.TYPE_INPUT_METHOD }
            ?: ax.windows.firstOrNull { it.isActive && it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
        win?.root?.packageName?.toString().orEmpty()
    }

    private suspend fun waitForForegroundPackage(expectedPkg: String, timeoutMs: Long = 4_500L): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (!closed && System.currentTimeMillis() < deadline) {
            if (currentForegroundPackage() == expectedPkg) return true
            delay(100)
        }
        return currentForegroundPackage() == expectedPkg
    }

    /** Removes the app in front from Recents, as a person would, and returns to the home screen. */
    private suspend fun closeApp(query: String): StepExecOutcome {
        val front = currentForegroundPackage()
        if (query.isNotBlank() && matchApps(query).none { it.second == front }) {
            speak("ఆ యాప్ ఇప్పుడు ముందు తెరిచి లేదు")
            return StepExecOutcome(ok = true, message = "$query is not in front")
        }
        val home = owner.packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)
            ?.activityInfo?.packageName
        if (front.isNotEmpty() && front != home) {
            if (withContext(Dispatchers.Main) { ax.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS) }) {
                // Recents opens with the current app in the middle. Wait for its animation before swiping it away.
                delay(1_000)
                if (currentForegroundPackage() != front) {
                    val x = captureSize.first / 2
                    dispatchDirect(
                        "drag",
                        JSONObject().put("from_x", x).put("from_y", captureSize.second * 11 / 20)
                            .put("to_x", x).put("to_y", captureSize.second / 40),
                    )
                    delay(500)
                }
            }
        }
        val done = withContext(Dispatchers.Main) { ax.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME) }
        delay(200)
        return StepExecOutcome(ok = done, message = if (done) "" else "Could not close the app")
    }

    /** Installed apps matching a spoken name, as label and package. */
    private fun matchApps(query: String): List<Pair<String, String>> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return emptyList()
        val pm = owner.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(intent, 0)
            .filter { it.activityInfo.packageName != owner.packageName }

        val candidates = apps.map { it.loadLabel(pm).toString() to it.activityInfo.packageName }
            .distinctBy { it.second }

        val exact = candidates.filter { it.first.equals(q, ignoreCase = true) || it.second.equals(q, ignoreCase = true) }
        val wordRe = Regex("\\b${Regex.escape(q)}\\b", RegexOption.IGNORE_CASE)
        val wordMatches = if (exact.isNotEmpty()) exact else candidates.filter {
            wordRe.containsMatchIn(it.first) || it.second.lowercase().endsWith(".$q")
        }
        return if (wordMatches.isNotEmpty()) wordMatches else candidates.filter {
            it.first.lowercase().contains(q) || it.second.lowercase().contains(q)
        }
    }

    private suspend fun openInstalledApp(query: String): LaunchOutcome {
        val pm = owner.packageManager
        val fuzzyMatches = matchApps(query)
        if (fuzzyMatches.isEmpty()) return LaunchOutcome.NotFound(query)
        if (fuzzyMatches.size > 1) {
            return LaunchOutcome.Ambiguous(query, fuzzyMatches.map { it.first }.take(4))
        }
        val (label, pkg) = fuzzyMatches.first()
        if (FinanceApps.contains(owner, pkg)) throw FinanceBlockedException(label)
        if (currentForegroundPackage() == pkg) {
            return LaunchOutcome.AlreadyForeground(label, pkg)
        }
        val launch = pm.getLaunchIntentForPackage(pkg) ?: return LaunchOutcome.NotFound(query)
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ax.startActivity(launch)
        val verified = waitForForegroundPackage(pkg, 4_500L)
        return LaunchOutcome.Launched(label, pkg, verified)
    }

    private fun speak(text: String) {
        if (closed || text.isBlank()) return
        // Replies are only spoken. Text appears when the phone has no voice to say them with.
        if (!ttsReady) {
            owner.showBanner(text.take(140))
            return
        }
        val id = "joy-${System.nanoTime()}"
        // Set before posting so the mic cannot reopen ahead of the speech. The deadline covers engines that never report back.
        speechDeadline = SystemClock.elapsedRealtime() + (text.length * 130L + 4_000L).coerceAtMost(60_000L)
        lastSpokenText = text
        pendingUtterance = id
        main.post {
            val engine = tts
            if (closed || engine == null) {
                speechFinished(id)
                return@post
            }
            val telugu = text.any { it in '\u0C00'..'\u0C7F' }
            val wanted = if (telugu) Locale.forLanguageTag("te-IN") else Locale.forLanguageTag("en-IN")
            if (engine.setLanguage(wanted) < TextToSpeech.LANG_AVAILABLE) engine.setLanguage(Locale.getDefault())
            if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) speechFinished(id)
        }
    }

    private fun fail(reason: String) {
        main.post { if (!closed) owner.end(reason) }
    }

    override fun close() {
        closed = true
        activeJob?.cancel()
        confirmOverlay.cancel()
        main.removeCallbacks(listenAgain)
        main.post {
            wakeWord.close()
            button.hide()
            speech?.destroy()
            speech = null
            tts?.stop()
            tts?.shutdown()
            tts = null
        }
        runCatching { liveSocket?.close() }
        scope.launch {
            js?.close()
            kernelDispatcher.close()
        }
    }
}
