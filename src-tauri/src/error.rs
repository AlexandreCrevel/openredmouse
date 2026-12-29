//! Errors as the page receives them: a stable code it translates, and an English detail.

use std::fmt;

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Code {
    /// No receiver and no cable.
    NotFound,
    /// A newer M913 with another protocol.
    Unsupported,
    PermissionDenied,
    Asleep,
    Unplugged,
    /// The mouse acknowledged a write but did not keep it.
    NotStored,
    /// The mouse no longer holds what the page last read.
    Changed,
    Invalid,
    NotAProfile,
    ProfileExists,
    File,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Error {
    pub code: Code,
    pub detail: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(code: Code, detail: impl Into<String>) -> Self {
        Error {
            code,
            detail: detail.into(),
        }
    }

    pub fn invalid(detail: impl Into<String>) -> Self {
        Error::new(Code::Invalid, detail)
    }

    pub fn file(detail: impl fmt::Display) -> Self {
        Error::new(Code::File, detail.to_string())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.detail)
    }
}
