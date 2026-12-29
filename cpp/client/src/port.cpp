// Port of src.providers.anthropic.client (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module client;
namespace client {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] bool scheme_char(char ch, bool first) {
  if (first) return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '+' || ch == '.' || ch == '-';
}
[[nodiscard]] bool pathname_ends_v1(std::string_view base, std::string* pathname_out = nullptr) {
  const std::size_t colon = base.find(':');
  if (colon == std::string_view::npos || colon == 0) return false;
  for (std::size_t i = 0; i < colon; ++i) if (!scheme_char(base[i], i == 0)) return false;
  std::string_view after = base.substr(colon + 1);
  std::string pathname;
  if (after.starts_with("//")) {
    std::string_view rest = after.substr(2);
    const std::size_t slash = rest.find('/');
    const std::size_t query = rest.find_first_of("?#");
    std::size_t authority_end = rest.size();
    if (slash != std::string_view::npos) authority_end = slash;
    if (query != std::string_view::npos && query < authority_end) authority_end = query;
    const std::string_view authority = rest.substr(0, authority_end);
    if (authority.empty() && !(base.size() >= colon + 5 && (base.substr(0, colon) == "file" || base.substr(0, colon) == "FILE"))) return false;
    const std::size_t path_start = authority_end;
    std::size_t path_end = rest.size();
    const std::size_t q = rest.find_first_of("?#", path_start);
    if (q != std::string_view::npos) path_end = q;
    pathname = std::string(rest.substr(path_start, path_end > path_start ? path_end - path_start : 0));
  } else {
    if (after.empty()) return false;
    const std::size_t end = after.find_first_of("?#");
    pathname = std::string(after.substr(0, end == std::string_view::npos ? after.size() : end));
  }
  while (!pathname.empty() && pathname.back() == '/') pathname.pop_back();
  if (pathname_out != nullptr) *pathname_out = pathname;
  return pathname.size() >= 3 && pathname.compare(pathname.size() - 3, 3, "/v1") == 0;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> anthropicApiRoot(std::string_view baseURL) {
  std::string base(baseURL);
  while (!base.empty() && base.back() == '/') base.pop_back();
  return pathname_ends_v1(base) ? base : base + "/v1";
}
[[nodiscard]] cppan::Result<cppan::Json> registerAnthropic(const cppan::Json& ctx, const cppan::Json& config) {
  (void)config;
  if (ctx.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'on')"));
  return cppan::unexpected(type_error("ctx.on is not a function"));
}
}  // namespace client
