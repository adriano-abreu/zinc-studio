//! System audio (what the speakers play), recorded with WASAPI loopback into a WAV file.
//! WebView2 has no loopback capture of its own, so this replaces Chromium's.

use crate::capture::now_ms;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Arc;

pub struct Loopback {
    stop: mpsc::Sender<()>,
    thread: Option<std::thread::JoinHandle<()>>,
    /// Wall-clock ms of the first captured sample (0 until then).
    first_sample: Arc<AtomicU64>,
    pub file: PathBuf,
}

impl Loopback {
    /// Stops and returns the start time of the audio, or None when nothing was captured.
    pub fn finish(mut self) -> Option<f64> {
        let _ = self.stop.send(());
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        let at = self.first_sample.load(Ordering::SeqCst);
        (at > 0 && self.file.exists()).then_some(at as f64)
    }
}

pub fn start(file: PathBuf) -> Result<Loopback, String> {
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let first_sample = Arc::new(AtomicU64::new(0));
    let first = first_sample.clone();
    let path = file.clone();
    // cpal streams are not Send: they live and die on this thread.
    let thread = std::thread::spawn(move || {
        let run = || -> Result<(cpal::Stream, cpal::Stream, Arc<parking_lot::Mutex<Option<hound::WavWriter<std::io::BufWriter<std::fs::File>>>>>), String> {
            let host = cpal::default_host();
            let device = host.default_output_device().ok_or("nenhuma saída de áudio")?;
            let config = device.default_output_config().map_err(|e| e.to_string())?;
            let channels = config.channels();
            let spec = hound::WavSpec { channels, sample_rate: config.sample_rate().0, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
            let writer = Arc::new(parking_lot::Mutex::new(Some(hound::WavWriter::create(&path, spec).map_err(|e| e.to_string())?)));
            let w = writer.clone();
            let err = |e: cpal::StreamError| log::error!("áudio do sistema: {e}");
            let stream_config: cpal::StreamConfig = config.clone().into();
            // On WASAPI an input stream on an output device is a loopback capture.
            let input = match config.sample_format() {
                cpal::SampleFormat::F32 => device.build_input_stream(
                    &stream_config,
                    move |data: &[f32], _| {
                        if first.load(Ordering::Relaxed) == 0 {
                            first.store(now_ms() as u64, Ordering::SeqCst);
                        }
                        if let Some(w) = w.lock().as_mut() {
                            for s in data {
                                let _ = w.write_sample(*s);
                            }
                        }
                    },
                    err,
                    None,
                ),
                cpal::SampleFormat::I16 => device.build_input_stream(
                    &stream_config,
                    move |data: &[i16], _| {
                        if first.load(Ordering::Relaxed) == 0 {
                            first.store(now_ms() as u64, Ordering::SeqCst);
                        }
                        if let Some(w) = w.lock().as_mut() {
                            for s in data {
                                let _ = w.write_sample(*s as f32 / 32768.0);
                            }
                        }
                    },
                    err,
                    None,
                ),
                f => return Err(format!("formato de áudio não suportado: {f:?}")),
            }
            .map_err(|e| e.to_string())?;
            // Loopback delivers nothing while the output is silent, which would shift the
            // audio against the video; playing silence keeps the clock running.
            let silence = device
                .build_output_stream_raw(&stream_config, config.sample_format(), |data: &mut cpal::Data, _| {
                    data.bytes_mut().fill(0);
                }, err, None)
                .map_err(|e| e.to_string())?;
            silence.play().map_err(|e| e.to_string())?;
            input.play().map_err(|e| e.to_string())?;
            Ok((input, silence, writer))
        };
        match run() {
            Ok((input, silence, writer)) => {
                let _ = ready_tx.send(Ok(()));
                let _ = stop_rx.recv();
                drop(input);
                drop(silence);
                if let Some(w) = writer.lock().take() {
                    let _ = w.finalize();
                }
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
            }
        }
    });
    ready_rx.recv().map_err(|e| e.to_string())??;
    Ok(Loopback { stop: stop_tx, thread: Some(thread), first_sample, file })
}
