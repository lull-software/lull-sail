//! sherpa-onnx, which runs the speech models. The library is a download (engine/models.fret), so it
//! is opened while Sail runs, and this package needs nothing but Rust itself.
//!
//! Sound goes in and comes out as 16-bit samples, the way the microphone gives it.
#[allow(dead_code)]
mod abi;
use abi::*;
use std::ffi::{c_char, c_int, c_void, CStr, CString, NulError};
use std::mem::zeroed;
use std::ptr::null;

const RATE: i32 = 16_000;
/// The version abi.rs was made for. Another one may have other structs.
const VERSION: &str = "2.0.4";

extern "C" {
    fn dlopen(path: *const c_char, how: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}
const RTLD_NOW: c_int = 2;

/// Something of the library, which only the library looks into.
type Handle = *const c_void;

macro_rules! functions {
    ($($name:ident = $symbol:literal ($($given:ty),*) $(-> $gives:ty)?;)*) => {
        struct Functions { $($name: unsafe extern "C" fn($($given),*) $(-> $gives)?,)* }
        impl Functions {
            unsafe fn of(library: *mut c_void) -> Result<Self, String> {
                Ok(Functions { $($name: {
                    let found = dlsym(library, concat!("SherpaOnnx", $symbol, "\0").as_ptr().cast());
                    if found.is_null() { return Err(concat!("sherpa-onnx has no ", $symbol).into()) }
                    std::mem::transmute(found)
                },)* })
            }
        }
    };
}
functions! {
    version = "GetVersionStr"() -> *const c_char;
    vad = "CreateVoiceActivityDetector"(&VadModelConfig, f32) -> Handle;
    vad_accept = "VoiceActivityDetectorAcceptWaveform"(Handle, *const f32, i32);
    vad_detected = "VoiceActivityDetectorDetected"(Handle) -> i32;
    vad_empty = "VoiceActivityDetectorEmpty"(Handle) -> i32;
    vad_front = "VoiceActivityDetectorFront"(Handle) -> *const SpeechSegment;
    vad_pop = "VoiceActivityDetectorPop"(Handle);
    vad_flush = "VoiceActivityDetectorFlush"(Handle);
    vad_reset = "VoiceActivityDetectorReset"(Handle);
    vad_end = "DestroyVoiceActivityDetector"(Handle);
    segment_end = "DestroySpeechSegment"(*const SpeechSegment);
    writer = "CreateOfflineRecognizer"(&OfflineRecognizerConfig) -> Handle;
    writer_end = "DestroyOfflineRecognizer"(Handle);
    writer_stream = "CreateOfflineStream"(Handle) -> Handle;
    writer_accept = "AcceptWaveformOffline"(Handle, i32, *const f32, i32);
    writer_decode = "DecodeOfflineStream"(Handle, Handle);
    writer_result = "GetOfflineStreamResult"(Handle) -> *const OfflineRecognizerResult;
    writer_result_end = "DestroyOfflineRecognizerResult"(*const OfflineRecognizerResult);
    writer_stream_end = "DestroyOfflineStream"(Handle);
    voices = "CreateSpeakerEmbeddingExtractor"(&SpeakerEmbeddingExtractorConfig) -> Handle;
    voices_end = "DestroySpeakerEmbeddingExtractor"(Handle);
    voices_size = "SpeakerEmbeddingExtractorDim"(Handle) -> i32;
    voices_stream = "SpeakerEmbeddingExtractorCreateStream"(Handle) -> Handle;
    voices_ready = "SpeakerEmbeddingExtractorIsReady"(Handle, Handle) -> i32;
    voices_compute = "SpeakerEmbeddingExtractorComputeEmbedding"(Handle, Handle) -> *const f32;
    voices_vector_end = "SpeakerEmbeddingExtractorDestroyEmbedding"(*const f32);
    stream_accept = "OnlineStreamAcceptWaveform"(Handle, i32, *const f32, i32);
    stream_finished = "OnlineStreamInputFinished"(Handle);
    stream_end = "DestroyOnlineStream"(Handle);
    reader = "CreateOfflineTts"(&OfflineTtsConfig) -> Handle;
    reader_rate = "OfflineTtsSampleRate"(Handle) -> i32;
    reader_end = "DestroyOfflineTts"(Handle);
    reader_make = "OfflineTtsGenerateWithConfig"(Handle, *const c_char, &GenerationConfig, Handle, Handle) -> *const GeneratedAudio;
    reader_audio_end = "DestroyOfflineTtsGeneratedAudio"(*const GeneratedAudio);
}

fn floats(sound: &[u8]) -> Vec<f32> {
    sound.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect()
}
/// `full` is what the loudest sample counts as: 32768 gives back what `floats` was given.
fn samples(l: &[f32], full: f32) -> Vec<u8> {
    l.iter().flat_map(|x| ((x * full).round() as i16).to_le_bytes()).collect()
}
unsafe fn list<'a, T>(at: *const T, n: i32) -> &'a [T] {
    if at.is_null() || n <= 0 {
        &[]
    } else {
        std::slice::from_raw_parts(at, n as usize)
    }
}
fn made(what: Handle, name: &str) -> Result<Handle, String> {
    if what.is_null() {
        Err(format!("sherpa-onnx could not load {name}"))
    } else {
        Ok(what)
    }
}

/// Texts for a config. The library copies what it is given, so they only live while it loads.
#[derive(Default)]
struct Texts(Vec<CString>);
impl Texts {
    fn at(&mut self, t: &str) -> Result<*const c_char, String> {
        let t = CString::new(t).map_err(|e: NulError| e.to_string())?;
        let at = t.as_ptr();
        self.0.push(t);
        Ok(at)
    }
}

/// The library stays open until the program ends.
pub struct Library(&'static Functions);

pub fn open(file: &str) -> Result<Library, String> {
    let mut texts = Texts::default();
    unsafe {
        let library = dlopen(texts.at(file)?, RTLD_NOW);
        if library.is_null() {
            return Err(CStr::from_ptr(dlerror()).to_string_lossy().into());
        }
        let found = Functions::of(library)?;
        let version = CStr::from_ptr((found.version)()).to_string_lossy();
        if version != VERSION {
            return Err(format!("{file} is sherpa-onnx {version}, and Sail needs {VERSION}"));
        }
        Ok(Library(Box::leak(Box::new(found))))
    }
}

/// Silero VAD: finds stretches of speech in frames of 512 samples.
pub struct Vad {
    lib: &'static Functions,
    vad: Handle,
}
unsafe impl Send for Vad {}

pub fn vad(library: &Library, model: &str, silence: f64, speech: f64) -> Result<Vad, String> {
    let (lib, mut texts) = (library.0, Texts::default());
    let vad = unsafe {
        let mut c: VadModelConfig = zeroed();
        c.silero_vad.model = texts.at(model)?;
        c.silero_vad.threshold = 0.5;
        c.silero_vad.min_silence_duration = silence as f32;
        c.silero_vad.min_speech_duration = speech as f32;
        c.silero_vad.max_speech_duration = 15.0;
        c.silero_vad.window_size = 512;
        c.sample_rate = RATE;
        c.num_threads = 1;
        c.provider = texts.at("cpu")?;
        (lib.vad)(&c, 30.0)
    };
    Ok(Vad { lib, vad: made(vad, model)? })
}
impl Vad {
    pub fn accept(&mut self, frame: &[u8]) {
        let frame = floats(frame);
        unsafe { (self.lib.vad_accept)(self.vad, frame.as_ptr(), frame.len() as i32) }
    }
    /// Somebody speaks now.
    pub fn speaks(&self) -> bool {
        unsafe { (self.lib.vad_detected)(self.vad) != 0 }
    }
    /// The next stretch of speech that is over.
    pub fn next(&mut self) -> Option<Vec<u8>> {
        unsafe {
            if (self.lib.vad_empty)(self.vad) != 0 {
                return None;
            }
            let found = (self.lib.vad_front)(self.vad);
            let sound = found.as_ref().map(|s| samples(list(s.samples, s.n), 32768.0));
            (self.lib.segment_end)(found);
            (self.lib.vad_pop)(self.vad);
            sound
        }
    }
    /// Ends what is being said.
    pub fn flush(&mut self) {
        unsafe { (self.lib.vad_flush)(self.vad) }
    }
    pub fn reset(&mut self) {
        unsafe { (self.lib.vad_reset)(self.vad) }
    }
}
impl Drop for Vad {
    fn drop(&mut self) {
        unsafe { (self.lib.vad_end)(self.vad) }
    }
}

/// Writes speech down. `close` gives its memory back at once, here and below.
pub struct Writer {
    lib: &'static Functions,
    writer: Handle,
}
unsafe impl Send for Writer {}
unsafe impl Sync for Writer {}

fn writer(
    library: &Library,
    folder: &str,
    threads: i64,
    kind: &str,
    set: impl FnOnce(&mut OfflineModelConfig, &mut dyn FnMut(&str) -> Result<*const c_char, String>) -> Result<(), String>,
) -> Result<Writer, String> {
    let (lib, mut texts) = (library.0, Texts::default());
    let writer = unsafe {
        let mut c: OfflineRecognizerConfig = zeroed();
        c.feat_config.sample_rate = RATE;
        c.feat_config.feature_dim = 80;
        c.model_config.num_threads = threads as i32;
        c.model_config.provider = texts.at("cpu")?;
        c.model_config.tokens = texts.at(&format!("{folder}/tokens.txt"))?;
        set(&mut c.model_config, &mut |name| texts.at(&format!("{folder}/{name}")))?;
        c.model_config.model_type = texts.at(kind)?;
        (lib.writer)(&c)
    };
    Ok(Writer { lib, writer: made(writer, folder)? })
}
pub fn moonshine(library: &Library, folder: &str, threads: i64) -> Result<Writer, String> {
    writer(library, folder, threads, "", |c, file| {
        c.moonshine.encoder = file("encoder_model.ort")?;
        c.moonshine.merged_decoder = file("decoder_model_merged.ort")?;
        Ok(())
    })
}
pub fn parakeet(library: &Library, folder: &str, threads: i64) -> Result<Writer, String> {
    writer(library, folder, threads, "nemo_transducer", |c, file| {
        c.transducer.encoder = file("encoder.int8.onnx")?;
        c.transducer.decoder = file("decoder.int8.onnx")?;
        c.transducer.joiner = file("joiner.int8.onnx")?;
        Ok(())
    })
}
impl Writer {
    pub fn close(self) {}
    pub fn write(&self, sound: &[u8]) -> String {
        let (lib, sound) = (self.lib, floats(sound));
        unsafe {
            let stream = (lib.writer_stream)(self.writer);
            (lib.writer_accept)(stream, RATE, sound.as_ptr(), sound.len() as i32);
            (lib.writer_decode)(self.writer, stream);
            let result = (lib.writer_result)(stream);
            let text = match result.as_ref() {
                Some(r) if !r.text.is_null() => CStr::from_ptr(r.text).to_string_lossy().into(),
                _ => String::new(),
            };
            (lib.writer_result_end)(result);
            (lib.writer_stream_end)(stream);
            text
        }
    }
}
impl Drop for Writer {
    fn drop(&mut self) {
        unsafe { (self.lib.writer_end)(self.writer) }
    }
}

/// Turns speech into a vector that says whose voice it is.
pub struct Voices {
    lib: &'static Functions,
    voices: Handle,
}
unsafe impl Send for Voices {}
unsafe impl Sync for Voices {}

pub fn voices(library: &Library, model: &str) -> Result<Voices, String> {
    let (lib, mut texts) = (library.0, Texts::default());
    let c = SpeakerEmbeddingExtractorConfig {
        model: texts.at(model)?,
        num_threads: 1,
        debug: 0,
        provider: texts.at("cpu")?,
    };
    Ok(Voices { lib, voices: made(unsafe { (lib.voices)(&c) }, model)? })
}
impl Voices {
    pub fn close(self) {}
    /// None for speech too short to say anything about.
    pub fn vector(&self, sound: &[u8]) -> Option<Vec<f64>> {
        let (lib, sound) = (self.lib, floats(sound));
        unsafe {
            let stream = (lib.voices_stream)(self.voices);
            (lib.stream_accept)(stream, RATE, sound.as_ptr(), sound.len() as i32);
            (lib.stream_finished)(stream);
            let vector = ((lib.voices_ready)(self.voices, stream) != 0).then(|| {
                let v = (lib.voices_compute)(self.voices, stream);
                let copied = list(v, (lib.voices_size)(self.voices)).iter().map(|x| *x as f64).collect();
                (lib.voices_vector_end)(v);
                copied
            });
            (lib.stream_end)(stream);
            vector
        }
    }
}
impl Drop for Voices {
    fn drop(&mut self) {
        unsafe { (self.lib.voices_end)(self.voices) }
    }
}

/// Supertonic, which reads a text aloud.
pub struct Reader {
    lib: &'static Functions,
    reader: Handle,
}
unsafe impl Send for Reader {}
unsafe impl Sync for Reader {}

pub fn supertonic(library: &Library, folder: &str, threads: i64) -> Result<Reader, String> {
    let (lib, mut texts) = (library.0, Texts::default());
    let reader = unsafe {
        let mut c: OfflineTtsConfig = zeroed();
        let mut file = |name| texts.at(&format!("{folder}/{name}"));
        let m = &mut c.model.supertonic;
        m.duration_predictor = file("duration_predictor.int8.onnx")?;
        m.text_encoder = file("text_encoder.int8.onnx")?;
        m.vector_estimator = file("vector_estimator.int8.onnx")?;
        m.vocoder = file("vocoder.int8.onnx")?;
        m.tts_json = file("tts.json")?;
        m.unicode_indexer = file("unicode_indexer.bin")?;
        m.voice_style = file("voice.bin")?;
        c.model.num_threads = threads as i32;
        c.model.provider = texts.at("cpu")?;
        (lib.reader)(&c)
    };
    Ok(Reader { lib, reader: made(reader, folder)? })
}
impl Reader {
    pub fn close(self) {}
    /// Samples in a second of what it makes.
    pub fn rate(&self) -> i64 {
        unsafe { (self.lib.reader_rate)(self.reader) as i64 }
    }
    pub fn make(&self, text: &str, voice: i64, speed: f64, steps: i64, language: &str) -> Result<Vec<u8>, String> {
        let mut texts = Texts::default();
        unsafe {
            let mut c: GenerationConfig = zeroed();
            c.sid = voice as i32;
            c.speed = speed as f32;
            c.num_steps = steps as i32;
            c.extra = texts.at(&format!("{{\"lang\":\"{language}\"}}"))?;
            let audio = (self.lib.reader_make)(self.reader, texts.at(text)?, &c, null(), null());
            let sound = audio.as_ref().map(|a| samples(list(a.samples, a.n), 32767.0)).unwrap_or_default();
            (self.lib.reader_audio_end)(audio);
            Ok(sound)
        }
    }
}
impl Drop for Reader {
    fn drop(&mut self) {
        unsafe { (self.lib.reader_end)(self.reader) }
    }
}
