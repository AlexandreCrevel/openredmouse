//! Memory map of the Redragon M913 (receiver 25a7:fa07, cable 25a7:fa08).
//!
//! Derived from m913ctl by Valentin Baron (MIT, see LICENSE-m913ctl), then checked against a real
//! mouse. Every record ends in a checksum, see [`ck`].
//!
//! | address             | contents                                            |
//! |---------------------|-----------------------------------------------------|
//! | 0x00                | 1000 / polling rate in Hz                           |
//! | 0x02                | number of DPI levels in use, 1 to 5                 |
//! | 0x0c                | 5 DPI levels: code, code, 0                         |
//! | 0x54                | light colour, R G B                                 |
//! | 0x58 / 0x5a / 0x5c  | light mode / brightness / speed                     |
//! | 0x60                | 16 buttons: type, p1, p2                            |
//! | 0x100 + 0x20 * n    | key sequence of button n (type 05)                  |
//! | 0x300 + 0x180 * n   | macro n, 0 to 14                                    |

/// Checksum that closes every record and report.
pub const fn ck(data: &[u8]) -> u8 {
    let mut sum: u8 = 0x55;
    let mut i = 0;
    while i < data.len() {
        sum = sum.wrapping_sub(data[i]);
        i += 1;
    }
    sum
}

pub fn closed(data: &[u8]) -> Vec<u8> {
    let mut v = data.to_vec();
    v.push(ck(data));
    v
}

/// A report carries at most this many bytes of memory.
pub const CHUNK: usize = 10;

pub const CMD_ONLINE: u8 = 0x03;
pub const CMD_BATTERY: u8 = 0x04;
pub const CMD_WRITE: u8 = 0x07;
pub const CMD_READ: u8 = 0x08;

pub const ADDR_POLLING: usize = 0x00;
pub const ADDR_DPI_COUNT: usize = 0x02;
pub const ADDR_DPI: usize = 0x0c;
pub const ADDR_COLOR: usize = 0x54;
pub const ADDR_LIGHT_MODE: usize = 0x58;
pub const ADDR_BRIGHTNESS: usize = 0x5a;
pub const ADDR_SPEED: usize = 0x5c;
pub const ADDR_RECORDS: usize = 0x60;
pub const SETTINGS_END: usize = 0xa0;
pub const ADDR_SLOTS: usize = 0x100;
pub const SLOT_SIZE: usize = 0x20;
/// Presses and releases per button. The mouse acknowledges longer sequences, then ignores them.
pub const SLOT_EVENTS: usize = 6;
pub const ADDR_MACROS: usize = 0x300;
pub const MACRO_SIZE: usize = 0x180;
pub const MACRO_COUNT: usize = 15;
pub const MACRO_NAME: usize = 0x1e;
pub const MACRO_EVENTS: usize = 70;
pub const MEMORY_END: usize = ADDR_MACROS + MACRO_SIZE * MACRO_COUNT;

pub const T_DISABLE: u8 = 0x00;
pub const T_MOUSE: u8 = 0x01;
pub const T_DPI: u8 = 0x02;
pub const T_FIRE: u8 = 0x04;
pub const T_SEQUENCE: u8 = 0x05;
pub const T_MACRO: u8 = 0x06;
pub const T_POLLING: u8 = 0x07;
pub const T_LIGHT: u8 = 0x08;

/// Event kinds, as pressed; see [`release`].
pub const EV_MODIFIER: u8 = 0x80;
pub const EV_KEY: u8 = 0x81;
pub const EV_MEDIA: u8 = 0x82;
pub const EV_MOUSE: u8 = 0x84;
pub const fn release(kind: u8) -> u8 {
    kind & 0x0f | 0x40
}

/// Button name -> index of its record.
#[rustfmt::skip]
pub const BUTTONS: [(&str, usize); 16] = [
    ("1", 0), ("2", 1), ("3", 2), ("4", 3), ("5", 4), ("6", 5),
    ("7", 8), ("8", 9), ("9", 12), ("10", 13), ("11", 14), ("12", 15),
    ("left", 7), ("right", 6), ("middle", 10), ("fire", 11),
];

pub const POLLING: [(u16, u8); 4] = [(125, 8), (250, 4), (500, 2), (1000, 1)];

/// DPI from 100 to 16000 in steps of 100 -> sensor code. Irregular, hence the table.
#[rustfmt::skip]
pub const DPI_CODES: [u8; 160] = [
    0x00, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x10, 0x11, 0x12,
    0x13, 0x14, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1d, 0x1e, 0x1f, 0x20, 0x21, 0x23, 0x25, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x2c, 0x2d, 0x2e, 0x2f, 0x30, 0x32, 0x33, 0x34, 0x35, 0x36, 0x38, 0x39,
    0x3a, 0x3b, 0x3c, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x44, 0x45, 0x46, 0x47, 0x48, 0x4a, 0x4b, 0x4c,
    0x4d, 0x4e, 0x50, 0x51, 0x52, 0x53, 0x54, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x5c, 0x5d, 0x5e, 0x5f,
    0x60, 0x62, 0x63, 0x64, 0x65, 0x66, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6e, 0x6f, 0x70, 0x71, 0x72,
    0x74, 0x75, 0x76, 0x77, 0x78, 0x7a, 0x7b, 0x7c, 0x7d, 0x7e, 0x80, 0x81, 0x82, 0x83, 0x84, 0x86,
    0x87, 0x88, 0x89, 0x8a, 0x8c, 0x8d, 0x8e, 0x8f, 0x90, 0x92, 0x93, 0x94, 0x95, 0x96, 0x98, 0x99,
    0x9a, 0x9b, 0x9c, 0x9e, 0x9f, 0xa0, 0xa1, 0xa2, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xaa, 0xab, 0xac,
    0xad, 0xae, 0xb0, 0xb1, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xbb, 0xbc, 0xbd,
];
