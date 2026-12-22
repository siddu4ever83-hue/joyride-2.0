package inc.`fun`.joyride.skydive

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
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
 * Waits for "Hey Joy" on the device. Nothing is recorded or uploaded, no sound is played and, unlike
 * SpeechRecognizer, no audio focus is taken, so songs and videos keep playing.
 */
internal class WakeWord(
    private val context: Context,
    private val onWake: () -> Unit,
    private val onUnavailable: () -> Unit,
) : AutoCloseable {
    private companion object {
        const val RATE = 16_000
        const val CHUNK = RATE / 10
    }

    private class Worker { @Volatile var running = true }

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)!!
    private val lock = Any()
    private var spotter: KeywordSpotter? = null
    private var worker: Worker? = null
    @Volatile private var broken = false
    @Volatile private var closed = false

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
        val heard = synchronized(lock) {
            try {
                self.running && !closed && listen(self)
            } catch (e: Throwable) {
                Log.w("Joyride", "Wake word stopped", e)
                if (e is LinkageError || spotter == null) broken = true
                false
            }
        }
        main.post {
            if (worker !== self) return@post
            worker = null
            when {
                heard -> onWake()
                closed -> Unit
                broken -> onUnavailable()
                // Another app, such as a call, may be holding the mic. Try again shortly.
                else -> main.postDelayed({ if (worker == null && self.running) start() }, 2_000)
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
            while (self.running && !closed) {
                val count = recorder.read(pcm, 0, pcm.size)
                check(count >= 0) { "Microphone read failed ($count)" }
                stream.acceptWaveform(FloatArray(count) { pcm[it] / 32768f }, RATE)
                while (engine.isReady(stream)) {
                    engine.decode(stream)
                    val name = engine.getResult(stream).keyword
                    if (name.isEmpty()) continue
                    engine.reset(stream)
                    // Lyrics such as "enjoy" sound like the short name, so songs need the full "Hey Joy".
                    if (name == "JOY" && audio.isMusicActive) continue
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
