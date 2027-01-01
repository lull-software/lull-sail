//! TLS 1.3 for the phone link, done by the OpenSSL of this computer. It is opened while Sail runs, once phones are on.
//!
//! Nothing here touches the network. What came in goes in, what has to go out comes out, and no call waits for the other side.
use std::ffi::{c_char, c_int, c_long, c_void, CStr, CString};
use std::mem::ManuallyDrop;
use std::net::{TcpListener, TcpStream};
use std::os::fd::FromRawFd;
use std::ptr::{null, null_mut};

extern "C" {
    fn dlopen(path: *const c_char, how: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
}
const RTLD_NOW: c_int = 2;

/// Something of OpenSSL, which only OpenSSL looks into.
type Handle = *mut c_void;

macro_rules! functions {
    ($($name:ident($($given:ty),*) $(-> $gives:ty)?;)*) => {
        #[allow(non_snake_case)]
        struct Functions { $($name: unsafe extern "C" fn($($given),*) $(-> $gives)?,)* }
        impl Functions {
            unsafe fn of(library: Handle) -> Result<Self, String> {
                Ok(Functions { $($name: {
                    let found = dlsym(library, concat!(stringify!($name), "\0").as_ptr().cast());
                    if found.is_null() { return Err(concat!("OpenSSL has no ", stringify!($name)).into()) }
                    std::mem::transmute(found)
                },)* })
            }
        }
    };
}
functions! {
    TLS_server_method() -> *const c_void;
    SSL_CTX_new(*const c_void) -> Handle;
    SSL_CTX_free(Handle);
    SSL_CTX_ctrl(Handle, c_int, c_long, Handle) -> c_long;
    SSL_CTX_set_num_tickets(Handle, usize) -> c_int;
    SSL_CTX_use_certificate(Handle, Handle) -> c_int;
    SSL_CTX_use_PrivateKey(Handle, Handle) -> c_int;
    SSL_new(Handle) -> Handle;
    SSL_free(Handle);
    SSL_set_accept_state(Handle);
    SSL_set_bio(Handle, Handle, Handle);
    SSL_read_ex(Handle, *mut c_void, usize, *mut usize) -> c_int;
    SSL_write_ex(Handle, *const c_void, usize, *mut usize) -> c_int;
    SSL_shutdown(Handle) -> c_int;
    SSL_get_error(Handle, c_int) -> c_int;
    BIO_s_mem() -> *const c_void;
    BIO_new(*const c_void) -> Handle;
    BIO_free(Handle) -> c_int;
    BIO_read(Handle, *mut c_void, c_int) -> c_int;
    BIO_write(Handle, *const c_void, c_int) -> c_int;
    BIO_ctrl_pending(Handle) -> usize;
    PEM_read_bio_X509(Handle, *mut Handle, *const c_void, *const c_char) -> Handle;
    X509_free(Handle);
    PEM_read_bio_PrivateKey(Handle, *mut Handle, *const c_void, *const c_char) -> Handle;
    PEM_write_bio_PrivateKey(Handle, Handle, *const c_void, *const c_void, c_int, *const c_void, *const c_void) -> c_int;
    EVP_PKEY_CTX_new_from_name(*const c_void, *const c_char, *const c_char) -> Handle;
    EVP_PKEY_CTX_free(Handle);
    EVP_PKEY_keygen_init(Handle) -> c_int;
    EVP_PKEY_CTX_set_group_name(Handle, *const c_char) -> c_int;
    EVP_PKEY_keygen(Handle, *mut Handle) -> c_int;
    EVP_PKEY_free(Handle);
    i2d_PUBKEY(Handle, *mut *mut u8) -> c_int;
    EVP_MD_CTX_new() -> Handle;
    EVP_MD_CTX_free(Handle);
    EVP_sha256() -> *const c_void;
    EVP_DigestSignInit(Handle, *mut Handle, *const c_void, *const c_void, Handle) -> c_int;
    EVP_DigestSign(Handle, *mut u8, *mut usize, *const u8, usize) -> c_int;
    ERR_clear_error();
    ERR_get_error() -> u64;
    ERR_reason_error_string(u64) -> *const c_char;
}
type Lib = &'static Functions;

const SET_SESSION_CACHE: c_int = 44;
const SET_LOWEST_VERSION: c_int = 123;
const SET_HIGHEST_VERSION: c_int = 124;
const TLS_1_3: c_long = 0x0304;
const WANTS_MORE: c_int = 2;
const SAID_GOODBYE: c_int = 6;
/// Given as the password of a key, so that OpenSSL never asks for one in the terminal.
const NO_PASSWORD: *const c_char = c"".as_ptr();

impl Functions {
    /// Why the last call went wrong.
    fn why(&self, what: &str) -> String {
        unsafe {
            let reason = (self.ERR_reason_error_string)((self.ERR_get_error)());
            let reason =
                if reason.is_null() { "no reason given".into() } else { CStr::from_ptr(reason).to_string_lossy() };
            (self.ERR_clear_error)();
            format!("{what}: {reason}")
        }
    }
    fn check(&self, ok: c_int, what: &str) -> Result<(), String> {
        if ok == 1 {
            Ok(())
        } else {
            Err(self.why(what))
        }
    }
}
/// Something of OpenSSL that is given back when it is dropped.
struct Owned(Handle, unsafe extern "C" fn(Handle));
impl Owned {
    fn new(lib: Lib, made: Handle, free: unsafe extern "C" fn(Handle), what: &str) -> Result<Self, String> {
        if made.is_null() {
            Err(lib.why(what))
        } else {
            Ok(Owned(made, free))
        }
    }
}
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { (self.1)(self.0) }
    }
}

/// Memory that OpenSSL reads from and writes to, in the place of a connection.
#[derive(Clone, Copy)]
struct Memory(Lib, Handle);
impl Memory {
    fn new(lib: Lib) -> Result<Self, String> {
        let made = unsafe { (lib.BIO_new)((lib.BIO_s_mem)()) };
        if made.is_null() {
            Err(lib.why("no memory"))
        } else {
            Ok(Memory(lib, made))
        }
    }
    /// Memory with this in it, for as long as `f` runs.
    fn with<T>(lib: Lib, what: &[u8], f: impl FnOnce(Memory) -> Result<T, String>) -> Result<T, String> {
        let memory = Memory::new(lib)?;
        let out = memory.put(what).and_then(|_| f(memory));
        unsafe { (lib.BIO_free)(memory.1) };
        out
    }
    fn put(self, what: &[u8]) -> Result<(), String> {
        for part in what.chunks(1 << 20) {
            let n = unsafe { (self.0.BIO_write)(self.1, part.as_ptr().cast(), part.len() as c_int) };
            if n != part.len() as c_int {
                return Err(self.0.why("no memory"));
            }
        }
        Ok(())
    }
    fn take(self) -> Vec<u8> {
        let mut out = vec![0; unsafe { (self.0.BIO_ctrl_pending)(self.1) }];
        let most = out.len().min(c_int::MAX as usize) as c_int;
        let n = unsafe { (self.0.BIO_read)(self.1, out.as_mut_ptr().cast(), most) };
        out.truncate(n.max(0) as usize);
        out
    }
}

/// OpenSSL stays open until the program ends.
pub struct Library(Lib);

/// Opens the first of these that this computer has.
pub fn open(names: &[String]) -> Result<Library, String> {
    for name in names {
        let name = CString::new(name.as_str()).map_err(|e| e.to_string())?;
        unsafe {
            let library = dlopen(name.as_ptr(), RTLD_NOW);
            if !library.is_null() {
                return Ok(Library(Box::leak(Box::new(Functions::of(library)?))));
            }
        }
    }
    Err("OpenSSL 3 is not installed".into())
}

fn read_key(lib: Lib, pem: &str) -> Result<Owned, String> {
    Memory::with(lib, pem.as_bytes(), |m| {
        let key = unsafe { (lib.PEM_read_bio_PrivateKey)(m.1, null_mut(), null(), NO_PASSWORD) };
        Owned::new(lib, key, lib.EVP_PKEY_free, "the key cannot be read")
    })
}
impl Library {
    /// A new private key on the curve P-256, as PEM.
    pub fn new_key(&self) -> Result<String, String> {
        let (lib, what) = (self.0, "no key could be made");
        unsafe {
            (lib.ERR_clear_error)();
            let maker = (lib.EVP_PKEY_CTX_new_from_name)(null(), c"EC".as_ptr(), null());
            let maker = Owned::new(lib, maker, lib.EVP_PKEY_CTX_free, what)?;
            lib.check((lib.EVP_PKEY_keygen_init)(maker.0), what)?;
            lib.check((lib.EVP_PKEY_CTX_set_group_name)(maker.0, c"P-256".as_ptr()), what)?;
            let mut key = null_mut();
            lib.check((lib.EVP_PKEY_keygen)(maker.0, &mut key), what)?;
            let key = Owned::new(lib, key, lib.EVP_PKEY_free, what)?;
            Memory::with(lib, &[], |m| {
                lib.check((lib.PEM_write_bio_PrivateKey)(m.1, key.0, null(), null(), 0, null(), null()), what)?;
                String::from_utf8(m.take()).map_err(|e| e.to_string())
            })
        }
    }
    /// The public half of a private key, as the SubjectPublicKeyInfo of a certificate.
    pub fn public_key(&self, key: &str) -> Result<Vec<u8>, String> {
        let (lib, what) = (self.0, "the key has no public half");
        let key = read_key(lib, key)?;
        unsafe {
            let size = (lib.i2d_PUBKEY)(key.0, null_mut());
            if size <= 0 {
                return Err(lib.why(what));
            }
            let mut out = vec![0; size as usize];
            // It moves the pointer that it is given.
            let mut at = out.as_mut_ptr();
            if (lib.i2d_PUBKEY)(key.0, &mut at) != size {
                return Err(lib.why(what));
            }
            Ok(out)
        }
    }
    /// Signs the SHA-256 of something.
    pub fn sign(&self, key: &str, what: &[u8]) -> Result<Vec<u8>, String> {
        let (lib, wrong) = (self.0, "the key cannot sign");
        let key = read_key(lib, key)?;
        unsafe {
            let signer = Owned::new(lib, (lib.EVP_MD_CTX_new)(), lib.EVP_MD_CTX_free, wrong)?;
            lib.check((lib.EVP_DigestSignInit)(signer.0, null_mut(), (lib.EVP_sha256)(), null(), key.0), wrong)?;
            let mut size = 0;
            lib.check((lib.EVP_DigestSign)(signer.0, null_mut(), &mut size, what.as_ptr(), what.len()), wrong)?;
            let mut out = vec![0; size];
            lib.check((lib.EVP_DigestSign)(signer.0, out.as_mut_ptr(), &mut size, what.as_ptr(), what.len()), wrong)?;
            out.truncate(size);
            Ok(out)
        }
    }
    /// What answers phones with this key and its certificate, both as PEM.
    pub fn server(&self, key: &str, cert: &str) -> Result<Server, String> {
        let lib = self.0;
        unsafe {
            (lib.ERR_clear_error)();
            let server = Owned::new(lib, (lib.SSL_CTX_new)((lib.TLS_server_method)()), lib.SSL_CTX_free, "no TLS")?;
            let set = |what, to| (lib.SSL_CTX_ctrl)(server.0, what, to, null_mut()) as c_int;
            lib.check(set(SET_LOWEST_VERSION, TLS_1_3), "no TLS 1.3")?;
            lib.check(set(SET_HIGHEST_VERSION, TLS_1_3), "no TLS 1.3")?;
            // Every connection begins from nothing, so there is no earlier one to go on with.
            set(SET_SESSION_CACHE, 0);
            lib.check((lib.SSL_CTX_set_num_tickets)(server.0, 0), "no TLS")?;
            let cert = Memory::with(lib, cert.as_bytes(), |m| {
                let cert = (lib.PEM_read_bio_X509)(m.1, null_mut(), null(), NO_PASSWORD);
                Owned::new(lib, cert, lib.X509_free, "the certificate cannot be read")
            })?;
            lib.check((lib.SSL_CTX_use_certificate)(server.0, cert.0), "the certificate cannot be used")?;
            lib.check((lib.SSL_CTX_use_PrivateKey)(server.0, read_key(lib, key)?.0), "the key cannot be used")?;
            Ok(Server { lib, server })
        }
    }
}

pub struct Server {
    lib: Lib,
    server: Owned,
}
unsafe impl Send for Server {}

impl Server {
    /// One connection, from its first byte on.
    pub fn session(&self) -> Result<Session, String> {
        let lib = self.lib;
        unsafe {
            let ssl = Owned::new(lib, (lib.SSL_new)(self.server.0), lib.SSL_free, "no memory")?;
            let input = Memory::new(lib)?;
            let output = Memory::new(lib).inspect_err(|_| {
                (lib.BIO_free)(input.1);
            })?;
            // From here on both belong to the connection, which gives them back with itself.
            (lib.SSL_set_bio)(ssl.0, input.1, output.1);
            (lib.SSL_set_accept_state)(ssl.0);
            Ok(Session { lib, ssl, input, output, over: false })
        }
    }
}

pub struct Session {
    lib: Lib,
    ssl: Owned,
    input: Memory,
    output: Memory,
    over: bool,
}
unsafe impl Send for Session {}

impl Session {
    /// Takes what came in, and gives what it says. It also shakes hands, so `sealed` may have something to send after it. It fails on
    /// anything that is not right, and then the connection is over.
    pub fn open(&mut self, sealed: &[u8]) -> Result<Vec<u8>, String> {
        let (lib, mut out, mut part) = (self.lib, vec![], [0u8; 16384]);
        if self.over {
            return Ok(out);
        }
        self.input.put(sealed)?;
        loop {
            let mut size = 0;
            unsafe {
                (lib.ERR_clear_error)();
                let ok = (lib.SSL_read_ex)(self.ssl.0, part.as_mut_ptr().cast(), part.len(), &mut size);
                if ok == 1 {
                    out.extend_from_slice(part.get(..size).unwrap_or_default());
                    continue;
                }
                match (lib.SSL_get_error)(self.ssl.0, ok) {
                    WANTS_MORE => return Ok(out),
                    SAID_GOODBYE => {
                        self.over = true;
                        return Ok(out);
                    }
                    _ => {
                        self.over = true;
                        return Err(lib.why("TLS"));
                    }
                }
            }
        }
    }
    /// The other side ended it, or something was wrong.
    pub fn over(&self) -> bool {
        self.over
    }
    /// Seals something to send.
    pub fn seal(&mut self, plain: &[u8]) -> Result<Vec<u8>, String> {
        if !plain.is_empty() {
            let mut size = 0;
            unsafe {
                (self.lib.ERR_clear_error)();
                let ok = (self.lib.SSL_write_ex)(self.ssl.0, plain.as_ptr().cast(), plain.len(), &mut size);
                self.lib.check(ok, "TLS")?;
            }
        }
        Ok(self.sealed())
    }
    /// What is ready to be sent.
    pub fn sealed(&mut self) -> Vec<u8> {
        self.output.take()
    }
    /// Says goodbye, and gives the last bytes to send. This gives its memory back at once, however many strangers call.
    pub fn end(self) -> Vec<u8> {
        unsafe {
            (self.lib.SSL_shutdown)(self.ssl.0);
            (self.lib.ERR_clear_error)();
        }
        self.output.take()
    }
}

/// The address at the other side of a connection, or none when it is gone. An IPv4 one is written as IPv4, also on a door for both.
pub fn caller(file: i32) -> Option<String> {
    let line = ManuallyDrop::new(unsafe { TcpStream::from_raw_fd(file) });
    Some(line.peer_addr().ok()?.ip().to_canonical().to_string())
}
/// The port of a door, for one that the system picked.
pub fn port_of(door: i32) -> std::io::Result<u16> {
    let door = ManuallyDrop::new(unsafe { TcpListener::from_raw_fd(door) });
    Ok(door.local_addr()?.port())
}
