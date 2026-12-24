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
