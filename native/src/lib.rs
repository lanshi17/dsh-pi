//! Node-API subset of oh-my-pi v17.4.2 (7ab849ade53d905c30ba2d1ae2126d92a47d2db8).
//! See THIRD_PARTY_NOTICES.md for the original authors and license.
mod fd;
mod js;
mod keys;
mod sixel;
mod text;

mod utils {
    pub const fn clamp_u32(value: u64) -> u32 {
        if value > u32::MAX as u64 { u32::MAX } else { value as u32 }
    }
}
