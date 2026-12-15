use core::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MathError {
    Overflow,
    DivisionByZero,
    InvalidInput,
    InvalidTimeDelta,
    InsufficientMargin,
    PriceOutOfBounds,
}

impl fmt::Display for MathError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Overflow => write!(f, "Arithmetic overflow"),
            Self::DivisionByZero => write!(f, "Division by zero"),
            Self::InvalidInput => write!(f, "Invalid input parameter"),
            Self::InvalidTimeDelta => write!(f, "Negative or invalid time delta"),
            Self::InsufficientMargin => write!(f, "Insufficient collateral margin"),
            Self::PriceOutOfBounds => write!(f, "Price outside valid market bounds"),
        }
    }
}
