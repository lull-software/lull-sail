extern "C" {
    fn access(path: *const std::ffi::c_char, how: i32) -> i32;
}
/// Whether this is a file that Sail may run.
pub fn runs(path: &str) -> bool {
    let Ok(name) = std::ffi::CString::new(path) else { return false };
    std::path::Path::new(path).is_file() && unsafe { access(name.as_ptr(), 1) == 0 }
}
