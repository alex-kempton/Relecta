//! Only who has the key gets in, and nobody else can read along.
//!
//! This is the Noise protocol, `NNpsk0`: both prove that they have the key, and each connection
//! gets fresh keys that are thrown away afterwards. So what someone recorded can't be read
//! later, even with the key. See <https://noiseprotocol.org/noise.html>.

use std::fmt;
use std::io::{self, Read, Write};

use sha2::{Digest, Sha256};
use snow::{Builder, HandshakeState, TransportState};

use crate::Stream;

const PATTERN: &str = "Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s";
const PROLOGUE: &[u8] = b"relecta nearby 1";
/// The most that fits in one piece, and how much of that is needed to check it.
const PIECE: usize = 65_535;
const CHECK: usize = 16;

/// Letters and digits that can't be mistaken for each other. There are 32, so each is 5 bits.
const LETTERS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH: usize = 16;

/// 80 random bits, in groups that can be read out loud. Used once, to give both a `Key`.
pub fn new_code() -> String {
    let mut bytes = [0; LENGTH];
    getrandom::fill(&mut bytes).expect("the system provides randomness");
    let letters: Vec<u8> = bytes.iter().map(|b| LETTERS[usize::from(b % 32)]).collect();
    letters.chunks(4).map(String::from_utf8_lossy).collect::<Vec<_>>().join("-")
}

/// What only one's own two devices know.
#[derive(Clone, PartialEq)]
pub struct Key([u8; 32]);

impl fmt::Debug for Key {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("Key")
    }
}

impl Key {
    pub fn random() -> Key {
        let mut key = [0; 32];
        getrandom::fill(&mut key).expect("the system provides randomness");
        Key(key)
    }

    /// `None` if it isn't a complete code.
    pub fn from_code(code: &str) -> Option<Key> {
        let code: Vec<u8> = code.to_uppercase().bytes().filter(|b| !matches!(b, b'-' | b' ')).collect();
        (code.len() == LENGTH && code.iter().all(|b| LETTERS.contains(b))).then(|| Key(hash("code", &code)))
    }

    pub fn to_hex(&self) -> String {
        hex(&self.0)
    }

    pub fn from_hex(text: &str) -> Option<Key> {
        let digits = text.bytes().map(|b| char::from(b).to_digit(16)).collect::<Option<Vec<u32>>>()?;
        let bytes: Vec<u8> = digits.chunks(2).map(|d| (d[0] * 16 + d.get(1).unwrap_or(&0)) as u8).collect();
        (digits.len() == 64).then(|| bytes.try_into().ok().map(Key))?
    }

    /// What the device is found under. It tells nothing about the key.
    pub fn name(&self) -> String {
        hex(&hash("name", &self.0)[..8])
    }
}

fn hash(what: &str, of: &[u8]) -> [u8; 32] {
    Sha256::new().chain_update("relecta nearby, ").chain_update(what).chain_update(":").chain_update(of).finalize().into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn refused(_: snow::Error) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, "The other device has another key.")
}

/// A connection with the other device, and with nobody else.
pub struct Secure<'a> {
    stream: Box<dyn Stream + 'a>,
    noise: TransportState,
    /// Received, and not read yet.
    rest: Vec<u8>,
    used: usize,
}

impl<'a> Secure<'a> {
    /// The one that looked for the other begins.
    pub fn begin(mut stream: Box<dyn Stream + 'a>, key: &Key) -> io::Result<Secure<'a>> {
        let mut hands = shake(key, true)?;
        send_hand(&mut *stream, &mut hands)?;
        receive_hand(&mut *stream, &mut hands)?;
        Secure::after(stream, hands)
    }

    pub fn answer(mut stream: Box<dyn Stream + 'a>, key: &Key) -> io::Result<Secure<'a>> {
        let mut hands = shake(key, false)?;
        receive_hand(&mut *stream, &mut hands)?;
        send_hand(&mut *stream, &mut hands)?;
        Secure::after(stream, hands)
    }

    fn after(stream: Box<dyn Stream + 'a>, hands: HandshakeState) -> io::Result<Secure<'a>> {
        let noise = hands.into_transport_mode().map_err(refused)?;
        Ok(Secure { stream, noise, rest: Vec::new(), used: 0 })
    }
}

fn shake(key: &Key, begins: bool) -> io::Result<HandshakeState> {
    let builder = Builder::new(PATTERN.parse().map_err(refused)?);
    let builder = builder.prologue(PROLOGUE).and_then(|b| b.psk(0, &key.0)).map_err(refused)?;
    if begins { builder.build_initiator() } else { builder.build_responder() }.map_err(refused)
}

fn send_hand(stream: &mut dyn Stream, hands: &mut HandshakeState) -> io::Result<()> {
    let mut piece = vec![0; 256];
    let length = hands.write_message(&[], &mut piece).map_err(refused)?;
    send_piece(stream, &piece[..length])
}

fn receive_hand(stream: &mut dyn Stream, hands: &mut HandshakeState) -> io::Result<()> {
    let piece = receive_piece(stream)?;
    hands.read_message(&piece, &mut vec![0; PIECE]).map_err(refused).map(drop)
}

fn send_piece(stream: &mut dyn Stream, piece: &[u8]) -> io::Result<()> {
    let mut whole = Vec::with_capacity(piece.len() + 2);
    whole.extend((piece.len() as u16).to_be_bytes());
    whole.extend(piece);
    stream.write_all(&whole)
}

fn receive_piece(stream: &mut dyn Stream) -> io::Result<Vec<u8>> {
    let mut length = [0; 2];
    stream.read_exact(&mut length)?;
    let mut piece = vec![0; usize::from(u16::from_be_bytes(length))];
    stream.read_exact(&mut piece)?;
    Ok(piece)
}

impl Write for Secure<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.is_empty() {
            return Ok(0);
        }
        let part = &bytes[..bytes.len().min(PIECE - CHECK)];
        let mut piece = vec![0; part.len() + CHECK];
        let length = self.noise.write_message(part, &mut piece).map_err(refused)?;
        send_piece(&mut *self.stream, &piece[..length])?;
        Ok(part.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.stream.flush()
    }
}

impl Read for Secure<'_> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        if self.used == self.rest.len() && !into.is_empty() {
            let piece = receive_piece(&mut *self.stream)?;
            self.rest.resize(PIECE, 0);
            let length = self.noise.read_message(&piece, &mut self.rest).map_err(refused)?;
            self.rest.truncate(length);
            self.used = 0;
        }
        let count = (self.rest.len() - self.used).min(into.len());
        into[..count].copy_from_slice(&self.rest[self.used..self.used + count]);
        self.used += count;
        Ok(count)
    }
}
