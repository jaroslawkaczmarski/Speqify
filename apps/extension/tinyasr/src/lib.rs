//! TinyASR for the browser: its C API (tinyasr_load, tinyasr_file_*) plus what JavaScript needs
//! around it. Adapted from TinyASR's own web/wasm/src/lib.rs (Apache-2.0).
#![allow(unsafe_code)]

pub use tinyasr;

use std::alloc::{Layout, alloc, dealloc};
use tinyasr::{Vad, VadState};

fn layout(n: usize) -> Layout {
    Layout::from_size_align(n.max(1), 16).unwrap()
}

/// `n` bytes for sound, model files and strings.
#[unsafe(no_mangle)]
pub extern "C" fn speqify_alloc(n: usize) -> *mut u8 {
    // SAFETY: the layout has a nonzero size.
    unsafe { alloc(layout(n)) }
}

/// # Safety
/// `p` came from `speqify_alloc(n)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn speqify_dealloc(p: *mut u8, n: usize) {
    unsafe { dealloc(p, layout(n)) }
}

/// Tells how much of a note is speech, in whatever language: TinyASR gives no text for one it
/// wasn't asked for, and then Speqify can say so instead of showing nothing.
pub struct Ear {
    vad: Vad,
    state: VadState,
    rest: Vec<f32>,
    speech: usize,
}

/// What the voice detector hears at a time, at 16 kHz.
const CHUNK: usize = 512;

/// `vad`: silero_vad.onnx. Null when it can't be read.
///
/// # Safety
/// `vad` points to `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn speqify_ear_new(vad: *const u8, len: usize) -> *mut Ear {
    match Vad::from_onnx(unsafe { core::slice::from_raw_parts(vad, len) }) {
        Ok(vad) => Box::into_raw(Box::new(Ear { vad, state: VadState::new(), rest: Vec::new(), speech: 0 })),
        Err(_) => core::ptr::null_mut(),
    }
}

/// # Safety
/// `ear` came from `speqify_ear_new`; `pcm` points to `n` samples.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn speqify_ear_hear(ear: *mut Ear, pcm: *const f32, n: usize) {
    let ear = unsafe { &mut *ear };
    ear.rest.extend_from_slice(unsafe { core::slice::from_raw_parts(pcm, n) });
    let whole = ear.rest.len() / CHUNK * CHUNK;
    for chunk in ear.rest[..whole].chunks_exact(CHUNK) {
        if ear.vad.chunk(&mut ear.state, chunk) > 0.5 {
            ear.speech += CHUNK;
        }
    }
    ear.rest.drain(..whole);
}

/// The seconds of speech heard so far. Ends the ear.
///
/// # Safety
/// `ear` came from `speqify_ear_new` and isn't used again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn speqify_ear_free(ear: *mut Ear) -> f32 {
    unsafe { Box::from_raw(ear) }.speech as f32 / 16_000.0
}

/// The build with threads: Web Workers run this module on the same memory, each with a stack and
/// thread-local storage of its own, and share the steps TinyASR splits up.
#[cfg(target_feature = "atomics")]
mod threads {
    use core::ffi::c_void;

    /// tinyasr.h: `void task(void *ctx, size_t i)`.
    type Task = unsafe extern "C" fn(ctx: *mut c_void, i: usize);

    #[link(wasm_import_module = "env")]
    unsafe extern "C" {
        /// JavaScript runs `task(ctx, i)` for every `i` below `n`, on the workers and this thread,
        /// and returns when all are done.
        fn parallel_for(n: usize, task: usize, ctx: *mut c_void);
    }

    unsafe extern "C" fn host(_user: *mut c_void, n: usize, task: Task, ctx: *mut c_void) {
        // SAFETY: `ctx` lives until every task has run, which is when this returns.
        unsafe { parallel_for(n, task as usize, ctx) }
    }

    /// The function to give to `tinyasr_set_parallel_for`.
    #[unsafe(no_mangle)]
    pub extern "C" fn speqify_parallel_for()
    -> unsafe extern "C" fn(*mut c_void, usize, Task, *mut c_void) {
        host
    }

    /// One task of a step.
    ///
    /// # Safety
    /// `task` and `ctx` came from a `parallel_for` that hasn't returned yet.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn speqify_task(task: usize, ctx: *mut c_void, i: usize) {
        // SAFETY: `task` is the table index of a `Task`, given to `parallel_for` above.
        let task: Task = unsafe { core::mem::transmute::<usize, Task>(task) };
        unsafe { task(ctx, i) }
    }
}
