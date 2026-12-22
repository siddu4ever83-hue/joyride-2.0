package inc.`fun`.joyride.skydive

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig

/**
 * Waits for the name "Johnny" on the device. Nothing is recorded or uploaded, no sound is played and, unlike
 * SpeechRecognizer, no audio focus is taken, so songs and videos keep playing.
 */
internal class WakeWord(
    private val context: Context,
    private val onWake: () -> Unit,
    private val onProblem: (String) -> Unit,
) : AutoCloseable {
    private companion object {
        const val RATE = 16_000
        const val CHUNK = RATE / 10
        const val SILENT_CHUNKS = 40
    }

    private class Worker { @Volatile var running = true }

    private val main = Handler(Looper.getMainLooper())
    private val lock = Any()
    private var spotter: KeywordSpotter? = null
    private var worker: Worker? = null
    @Volatile private var broken = false
    @Volatile private var closed = false
    private var reported = false

    // The native loader aborts the process on a missing file, so check first.
    private val installed = context.assets.list("kws").orEmpty().toSet()
        .containsAll(listOf("encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt", "keywords.txt"))

    /** Returns false when the engine cannot run, so the caller can offer a button instead. */
    fun start(): Boolean {
        if (closed || broken || !installed) return false
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false
        if (worker != null) return true
        val next = Worker()
        worker = next
        Thread({ run(next) }, "Joyride-Wake").start()
        return true
    }

    fun stop() {
        worker?.running = false
        worker = null
    }

    private fun run(self: Worker) {
        // Held for the whole run, so the previous worker has let go of the mic before this one opens it.
        var problem: String? = null
        val heard = synchronized(lock) {
            try {
                self.running && !closed && listen(self)
            } catch (e: Throwable) {
                Log.w("Joyride", "Wake word stopped", e)
                if (e is LinkageError || spotter == null) broken = true
                problem = e.message ?: e.javaClass.simpleName
                false
            }
        }
        main.post {
            if (worker !== self) return@post
            worker = null
            when {
                heard -> onWake()
                closed -> Unit
                else -> {
                    // Say why once. Another app, such as a call, may be holding the mic, so keep trying.
                    if (!reported) problem?.let { reported = true; onProblem(it) }
                    if (!broken) main.postDelayed({ if (worker == null && self.running) start() }, 2_000)
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun listen(self: Worker): Boolean {
        val engine = spotter ?: KeywordSpotter(
            assetManager = context.assets,
            config = KeywordSpotterConfig(
                featConfig = FeatureConfig(sampleRate = RATE, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = "kws/encoder.onnx", decoder = "kws/decoder.onnx", joiner = "kws/joiner.onnx",
                    ),
                    tokens = "kws/tokens.txt",
                    modelType = "zipformer2",
                ),
                keywordsFile = "kws/keywords.txt",
            ),
        ).also { spotter = it }
        val smallest = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val recorder = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, maxOf(smallest, CHUNK * 8),
        )
        val stream = engine.createStream("")
        try {
            check(recorder.state == AudioRecord.STATE_INITIALIZED) { "Microphone unavailable" }
            recorder.startRecording()
            val pcm = ShortArray(CHUNK)
            var silent = 0
            while (self.running && !closed) {
                val count = recorder.read(pcm, 0, pcm.size)
                check(count >= 0) { "Microphone read failed ($count)" }
                // Android feeds exact zeros instead of an error when it takes the mic away.
                silent = if ((0 until count).all { pcm[it] == 0.toShort() }) silent + 1 else 0
                check(silent < SILENT_CHUNKS) { "Android gives no sound from the mic" }
                stream.acceptWaveform(FloatArray(count) { pcm[it] / 32768f }, RATE)
                while (engine.isReady(stream)) {
                    engine.decode(stream)
                    val name = engine.getResult(stream).keyword
                    if (name.isEmpty()) continue
                    engine.reset(stream)
                    return self.running
                }
            }
            return false
        } finally {
            runCatching { recorder.stop() }
            recorder.release()
            stream.release()
        }
    }

    override fun close() {
        closed = true
        stop()
        Thread {
            synchronized(lock) {
                spotter?.release()
                spotter = null
            }
        }.start()
    }
}
