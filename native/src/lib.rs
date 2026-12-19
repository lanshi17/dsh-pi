//! Node-API subset of oh-my-pi v17.4.2 (7ab849ade53d905c30ba2d1ae2126d92a47d2db8).
//! See THIRD_PARTY_NOTICES.md for the original authors and license.
mod fd;
mod js;
mod keys;
mod sixel;
mod text;

// SGR mouse reports have no Command bit. Sample the local modifier only
// when the terminal has already delivered a left press to the application.
#[cfg(target_os = "macos")]
#[napi_derive::napi]
pub fn command_key_down() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceFlagsState(state_id: i32) -> u64;
    }
    const COMBINED_SESSION_STATE: i32 = 0;
    const MASK_COMMAND: u64 = 1 << 20;
    // SAFETY: the API accepts this session state ID and takes no pointers.
    unsafe { CGEventSourceFlagsState(COMBINED_SESSION_STATE) & MASK_COMMAND != 0 }
}

mod utils {
    pub const fn clamp_u32(value: u64) -> u32 {
        if value > u32::MAX as u64 { u32::MAX } else { value as u32 }
    }
}
