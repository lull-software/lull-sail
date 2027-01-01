/// The words of a name in lower case: every stretch of letters and digits, of any script.
pub fn words_of(name: &str) -> Vec<String> {
    let low = name.to_lowercase();
    low.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(String::from).collect()
}
