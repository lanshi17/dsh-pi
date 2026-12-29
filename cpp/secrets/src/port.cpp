// Port of src.shared.runtime.secrets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <regex>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module secrets;
namespace secrets {
namespace {
using cppan::Json;
constexpr auto ICASE = std::regex_constants::icase;
constexpr std::string_view P_KEYS = R"SEC(\b(?:(?:sk|rk)-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:tvly|xai|pplx)-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{20,}))SEC";
constexpr std::string_view P_TOKENS = R"SEC(\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36,}|hf_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{50,}|ya29\.[0-9A-Za-z_-]{20,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[0-9]-[A-Za-z0-9-]{10,}|whsec_[A-Za-z0-9]{20,}|SK[0-9a-fA-F]{32}|dop_v1_[a-f0-9]{64}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}))SEC";
constexpr std::string_view P_PEM = R"SEC(-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$))SEC";
constexpr std::string_view P_BEARER = R"SEC(\b((?:[Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc])[ \t]+)([A-Za-z0-9._~+/-]{12,}=*))SEC";
constexpr std::string_view P_URL = R"SEC(([A-Za-z][A-Za-z0-9+.-]*://[^/\s:@]+:)([^/\s@]{6,})(?=@))SEC";
constexpr std::string_view P_LABEL = R"SEC(((?:\b(?:[\w-]+[_-])?(?:api[ _-]?key|access[ _-]?key|secret[ _-]?key|private[ _-]?key|(?:access[ _-]?|refresh[ _-]?)?token|secret|password|passwd|passphrase)\b|密钥|私钥|令牌|密码|口令)["']?[ \t]*(?:[:=]|：)[ \t]*)(?:"((?:[^"\\\r\n]|\\.)+)(?="|\r|\n|$)|'([^'\r\n]+)(?='|\r|\n|$)|(\$\{\w+\}|[^\s,;，。；&"'`<>\[\]{}()]+)))SEC";
constexpr std::string_view P_MASK_KEY = R"SEC(\b(?:(?:sk|rk|tvly|xai|pplx|pypi)-|(?:sk|rk)_(?:live|test)_|gsk_|gh[pousr]_|github_pat_|glpat-|hf_|npm_|AIza|AKIA|ASIA|whsec_|dop_v1_|xox[abposr]-|xapp-[0-9]-)[A-Za-z0-9_-]*)SEC";
constexpr std::string_view P_MASK_BEARER = R"SEC((\b(?:Bearer|Basic)[ \t]+)([A-Za-z0-9._~+/-]+=*))SEC";
constexpr std::string_view P_MASK_CMD = R"SEC(^(\s*/secrets\s+)([\s\S]*)$)SEC";
[[nodiscard]] const std::regex& recognized() {
  static const std::regex re("(" + std::string(P_PEM) + ")|" + std::string(P_BEARER) + "|" + std::string(P_URL) +
                             "|(" + std::string(P_KEYS) + ")|(" + std::string(P_TOKENS) + ")");
  return re;
}
[[nodiscard]] const std::regex& labeled() {
  static const std::regex re(std::string(P_LABEL), ICASE);
  return re;
}
[[nodiscard]] const std::regex& label_placeholder() {
  static const std::regex re(R"SEC(^\$(?:\w+|\{\w+\})$)SEC");
  return re;
}
[[nodiscard]] const std::regex& bearer_word() {
  static const std::regex re(R"SEC(^Bearer$)SEC", ICASE);
  return re;
}
[[nodiscard]] const std::regex& secret_ref() {
  static const std::regex re(R"SEC(^(?:\[secret DSH_CHAT_[A-F0-9]{16}\]|\[redacted\])$)SEC");
  return re;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
template <typename Fn>
[[nodiscard]] std::string replace_all(const std::string& input, const std::regex& re, Fn&& fn) {
  std::string out;
  std::size_t consumed = 0;
  for (std::sregex_iterator it(input.cbegin(), input.cend(), re), end; it != end; ++it) {
    const std::smatch& match = *it;
    const std::size_t offset = static_cast<std::size_t>(match[0].first - input.cbegin());
    out.append(input.substr(consumed, offset - consumed));
    out += fn(match);
    consumed = offset + static_cast<std::size_t>(match.length());
  }
  out.append(input.substr(consumed));
  return out;
}
[[nodiscard]] std::string hide(std::string_view value) {
  std::string out;
  std::size_t index = 0;
  while (index < value.size()) {
    const unsigned char first = static_cast<unsigned char>(value[index]);
    if (first == '\r' || first == '\n') { out.push_back(static_cast<char>(first)); ++index; continue; }
    std::size_t width = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3
                        : (first & 0xF8) == 0xF0 ? 4 : 1;
    if (index + width > value.size()) width = 1;
    bool astral = width == 4;
    if (width > 1) {
      std::uint32_t cp = first & (width == 2 ? 0x1F : width == 3 ? 0x0F : 0x07);
      for (std::size_t i = 1; i < width; ++i) cp = (cp << 6) | (static_cast<unsigned char>(value[index + i]) & 0x3F);
      astral = cp > 0xFFFF;
    }
    out += astral ? "••" : "•";
    index += width;
  }
  return out;
}
template <typename Replace>
[[nodiscard]] std::string standalone(const std::string& plain, Replace&& replace) {
  return replace_all(plain, recognized(), [&](const std::smatch& m) -> std::string {
    if (m[2].matched) return m[2].str() + replace(m[3].str(), std::string_view("credential"));
    if (m[4].matched) return m[4].str() + replace(m[5].str(), std::string_view("credential"));
    const std::string_view kind = m[1].matched ? "private key" : m[6].matched ? "key" : "token";
    return replace(m[0].str(), kind);
  });
}
template <typename Replace>
[[nodiscard]] std::string replace_secrets_impl(std::string_view text, Replace&& replace) {
  const std::string source(text);
  std::string result;
  std::size_t from = 0;
  for (std::sregex_iterator it(source.cbegin(), source.cend(), labeled()), end; it != end; ++it) {
    const std::smatch& m = *it;
    const std::string value = m[2].matched ? m[2].str() : (m[3].matched ? m[3].str() : m[4].str());
    if (std::regex_match(value, label_placeholder()) || std::regex_match(value, bearer_word()) ||
        value == "-----BEGIN" || std::regex_match(value, secret_ref())) continue;
    const std::size_t match_at = static_cast<std::size_t>(m[0].first - source.cbegin());
    const std::size_t offset = match_at + static_cast<std::size_t>(m[1].length()) + (m[4].matched ? 0 : 1);
    result += standalone(source.substr(from, offset - from), replace) + replace(value, std::string_view("credential"));
    from = offset + value.size();
  }
  result += standalone(source.substr(from), replace);
  return result;
}
[[nodiscard]] std::string redact_replace(std::string_view value, std::string_view kind) {
  (void)value;
  if (kind == "credential") return "[redacted]";
  return "[redacted " + std::string(kind) + "]";
}
}  // namespace
[[nodiscard]] std::string_view replaceSecretsFast(std::string_view text, const cppan::Json& replace) {
  if (text.empty()) return {};
  static thread_local std::string fast_storage;
  (void)replace;
  bool hit = false;
  fast_storage = replace_secrets_impl(text, [&](std::string_view, std::string_view) -> std::string {
    hit = true;
    return "";
  });
  if (hit) throw type_error("replace is not a function");
  return fast_storage;
}
[[nodiscard]] std::string_view redactSecretsFast(std::string_view text) {
  if (text.empty()) return {};
  static thread_local std::string fast_storage;
  fast_storage = replace_secrets_impl(text, [](std::string_view value, std::string_view kind) {
    return redact_replace(value, kind);
  });
  return fast_storage;
}
[[nodiscard]] std::string_view maskSecretDraftFast(std::string_view text) {
  if (text.empty()) return {};
  static thread_local std::string fast_storage;
  fast_storage = replace_secrets_impl(text, [](std::string_view value, std::string_view) {
    return hide(value);
  });
  static const std::regex mask_key{std::string(P_MASK_KEY)};
  fast_storage = replace_all(fast_storage, mask_key, [](const std::smatch& m) { return hide(m[0].str()); });
  static const std::regex mask_bearer{std::string(P_MASK_BEARER), ICASE};
  fast_storage = replace_all(fast_storage, mask_bearer, [](const std::smatch& m) {
    return m[1].str() + hide(m[2].str());
  });
  static const std::regex mask_cmd{std::string(P_MASK_CMD), ICASE};
  std::smatch match;
  if (std::regex_search(fast_storage, match, mask_cmd) && match.size() > 2) {
    fast_storage = match[1].str() + hide(match[2].str());
  }
  return fast_storage;
}
[[nodiscard]] cppan::Result<std::string> replaceSecrets(std::string_view text, const cppan::Json& replace) {
  try {
    return std::string(replaceSecretsFast(text, replace));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> redactSecrets(std::string_view text) {
  return std::string(redactSecretsFast(text));
}
[[nodiscard]] cppan::Result<std::string> maskSecretDraft(std::string_view text) {
  return std::string(maskSecretDraftFast(text));
}
}  // namespace secrets
