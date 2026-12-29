// Port of src.terminal.chat.workspace.pins (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module pins;
namespace pins {
namespace {
using cppan::Json;
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] bool pinnable(std::string_view value) {
  std::size_t units = 0, index = 0;
  while (index < value.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(value, next);
    if (!cp.has_value()) { ++units; ++index; continue; }
    if (is_ws(*cp) || *cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) return false;
    units += *cp > 0xFFFF ? 2 : 1;
    index = next;
  }
  return units > 0 && units <= 200;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] cppan::PortError error(std::string message) {
  return cppan::PortError{"Error", std::move(message)};
}
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    auto canonical = std::filesystem::path(pwd).lexically_normal();
    if (!ec) return canonical.string();
    auto absolute = std::filesystem::absolute(pwd, ec);
    if (!ec) return absolute.string();
  }
  return std::filesystem::current_path(ec).string();
}
[[nodiscard]] std::string join_home(std::string_view home) {
  std::string combined(home);
  for (const std::string_view piece : {".dsh-pi", "pins.json"}) {
    if (!combined.empty() && !combined.ends_with('/')) combined.push_back('/');
    combined.append(piece);
  }
  const bool absolute = combined.starts_with('/');
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= combined.size()) {
    const std::size_t slash = combined.find('/', start);
    const std::string segment = slash == std::string::npos ? combined.substr(start)
                                                           : combined.substr(start, slash - start);
    if (segment == "..") { if (!parts.empty() && parts.back() != "..") parts.pop_back(); }
    else if (!segment.empty() && segment != ".") parts.push_back(segment);
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  std::string result = absolute ? "/" : "";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  return result;
}
[[nodiscard]] std::vector<std::string> normalize_ids(const Json& value) {
  const Json::Array* raw = nullptr;
  if (value.is_array()) raw = &value.as_array();
  else if (value.is_object()) {
    const Json* pinned = value.find("pinned");
    if (pinned != nullptr && pinned->is_array()) raw = &pinned->as_array();
  }
  std::vector<std::string> ids;
  if (raw == nullptr) return ids;
  for (const Json& entry : *raw) {
    if (!entry.is_string()) continue;
    const std::string id = trim_js(entry.as_string());
    if (!pinnable(id)) continue;
    bool seen = false;
    for (const std::string& existing : ids) if (existing == id) { seen = true; break; }
    if (seen) continue;
    ids.push_back(id);
    if (ids.size() >= 200) break;
  }
  return ids;
}
[[nodiscard]] std::vector<std::string> read_pins(std::string_view file) {
  std::string path(file);
  if (!path.starts_with('/')) path = base_cwd() + "/" + path;
  std::error_code type_error_code;
  if (!std::filesystem::is_regular_file(path, type_error_code)) return {};
  std::ifstream input(path, std::ios::binary);
  if (!input) return {};
  const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  try {
    const Json parsed = cppan::parse(content);
    return normalize_ids(parsed);
  } catch (...) {
    return {};
  }
}
[[nodiscard]] cppan::Result<Json> write_pins(std::string_view file, const Json& ids) {
  if (!ids.is_array()) return cppan::unexpected(type_error("ids is not iterable"));
  if (file.empty()) {
    return cppan::unexpected(error("ENOENT: no such file or directory, rename 'tmp' -> ''"));
  }
  std::string path(file);
  if (!path.starts_with('/')) path = base_cwd() + "/" + path;
  std::error_code ec;
  std::filesystem::path target(path);
  if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
  if (ec) return cppan::unexpected(error("ENOENT: cannot create pin directory"));
  std::ofstream out(target, std::ios::binary | std::ios::trunc);
  if (!out) return cppan::unexpected(error("ENOENT: cannot write pin file"));
  Json::Array pinned;
  for (const Json& item : ids.as_array()) pinned.push_back(item);
  out << "{\n  \"version\": 1,\n  \"pinned\": " << cppan::dump(Json::array(pinned)) << "\n}\n";
  return opaque_undefined();
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> pinsFilePath(std::string_view home) { return join_home(home); }
[[nodiscard]] cppan::Result<bool> isPinnableId(std::string_view value) { return pinnable(value); }
[[nodiscard]] cppan::Result<std::vector<std::string>> normalizePinnedIds(const cppan::Json& value) {
  return normalize_ids(value);
}
[[nodiscard]] cppan::Result<cppan::Json> readPins(std::string_view file) {
  Json::Array out;
  for (const std::string& id : read_pins(file)) out.push_back(Json::string(id));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> writePins(std::string_view file, const cppan::Json& ids) {
  cppan::Result<Json> written = write_pins(file, ids);
  if (!written.has_value()) return cppan::unexpected(written.error());
  return *written;
}
[[nodiscard]] cppan::Result<bool> pinSession(std::string_view file, std::string_view id) {
  if (!pinnable(id)) return cppan::unexpected(error("Invalid session id: \"" + std::string(id) + "\""));
  const auto current = read_pins(file);
  for (const std::string& item : current) if (item == id) return false;
  Json::Array ids;
  ids.push_back(Json::string(std::string(id)));
  for (const std::string& item : current) {
    if (ids.size() >= 200) break;
    ids.push_back(Json::string(item));
  }
  cppan::Result<Json> written = write_pins(file, Json::array(std::move(ids)));
  if (!written.has_value()) return cppan::unexpected(written.error());
  return true;
}
[[nodiscard]] cppan::Result<bool> unpinSession(std::string_view file, std::string_view id) {
  const auto current = read_pins(file);
  std::vector<std::string> next;
  for (const std::string& item : current) if (item != id) next.push_back(item);
  if (next.size() == current.size()) return false;
  Json::Array ids;
  for (const std::string& item : next) ids.push_back(Json::string(item));
  cppan::Result<Json> written = write_pins(file, Json::array(std::move(ids)));
  if (!written.has_value()) return cppan::unexpected(written.error());
  return true;
}
[[nodiscard]] cppan::Result<cppan::Json> orderPinnedFirst(const cppan::Json& items, const cppan::Json& pinned) {
  if (!items.is_array()) return cppan::unexpected(type_error("items is not iterable"));
  if (items.as_array().empty()) return Json::array();
  (void)pinned;
  return cppan::unexpected(type_error("pinned is not a function"));
}
[[nodiscard]] const cppan::Json& empty_json_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const std::vector<std::string>& empty_pin_ids() {
  static const std::vector<std::string> value;
  return value;
}
[[nodiscard]] std::string_view pinsFilePathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/pins.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = pinsFilePath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] bool isPinnableIdFast(std::string_view value) {
  if (value.empty()) return false;
  const cppan::Result<bool> built = isPinnableId(value);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const std::vector<std::string>* normalizePinnedIdsFast(const cppan::Json& value) {
  if (value.is_null()) return &empty_pin_ids();
  static thread_local std::vector<std::string> storage;
  const cppan::Result<std::vector<std::string>> built = normalizePinnedIds(value);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readPinsFast(std::string_view file) {
  if (file.empty()) return &empty_json_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = readPins(file);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] bool unpinSessionFast(std::string_view file, std::string_view id) {
  if (file.empty()) return false;
  const cppan::Result<bool> built = unpinSession(file, id);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const cppan::Json* orderPinnedFirstFast(const cppan::Json& items, const cppan::Json& pinned) {
  if (items.is_array() && items.as_array().empty()) return &empty_json_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = orderPinnedFirst(items, pinned);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace pins
