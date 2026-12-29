// Port of src.storage.blobs (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <vector>
#include <cstddef>
#include <string>
#include <string_view>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/blobs_support.hpp"
module blobs;
namespace blobs {
namespace {
using cppan::Json;
constexpr std::size_t BLOB_THRESHOLD_BYTES = 16 * 1024;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool valid_hex2(std::string_view value) {
  if (value.size() != 2) return false;
  for (char ch : value) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
  return true;
}
[[nodiscard]] bool valid_hash(std::string_view hash) {
  if (hash.size() != 64) return false;
  for (char ch : hash) {
    if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
  }
  return true;
}

[[nodiscard]] std::optional<std::string> optional_home(const Json& home) {
  if (home.is_string()) return home.as_string();
  if (home.is_null()) {
    const char* env = std::getenv("DSH_HOME");
    if (env != nullptr && env[0] != '\0') return std::string(env);
    return std::nullopt;
  }
  if (home.is_object() && home.find("$opaque") != nullptr) {
    const Json* kind = home.find("$opaque");
    if (kind != nullptr && kind->is_string() && kind->as_string() == "undefined") {
      const char* env = std::getenv("DSH_HOME");
      if (env != nullptr && env[0] != '\0') return std::string(env);
    }
    return std::nullopt;
  }
  return std::nullopt;
}

[[nodiscard]] std::string installation_home(const Json& home) {
  const auto value = optional_home(home);
  if (!value.has_value() || value->empty()) throw cppan::PortError{"Error", "DSH_HOME is not initialized"};
  return dshfs::resolve_path(*value);
}

[[nodiscard]] std::string blobs_root(const std::string& base, bool create) {
  const std::string root = dshfs::checked_data_path(base, "blobs", base);
  if (create) {
    std::error_code ec;
    std::filesystem::create_directories(root, ec);
  }
  return root;
}

[[nodiscard]] std::string blob_path(const std::string& hash, const Json& home, bool create) {
  if (!valid_hash(hash)) throw cppan::PortError{"Error", "Invalid blob hash"};
  const std::string base = installation_home(home);
  const std::string root = blobs_root(base, create);
  const std::string prefix_part = hash.substr(0, 2);
  if (create) {
    dshfs::checked_data_path(root, prefix_part, base);
    std::error_code ec;
    std::filesystem::create_directories((std::filesystem::path(root) / prefix_part).string(), ec);
  }
  return dshfs::checked_data_path(root, prefix_part + "/" + hash, base);
}

[[nodiscard]] bool is_blob_ref_value(const Json& value) {
  if (!value.is_object()) return false;
  if (value.as_object().size() != 2) return false;
  const Json* hash = value.find("$dshBlob");
  const Json* bytes = value.find("bytes");
  if (hash == nullptr || bytes == nullptr) return false;
  if (!hash->is_string() || !valid_hash(hash->as_string())) return false;
  if (!bytes->is_number()) return false;
  const double count = bytes->as_number();
  return std::isfinite(count) && std::trunc(count) == count && count > 0.0 && count <= 9007199254740991.0;
}

[[nodiscard]] bool is_blob_escape_value(const Json& value) {
  return value.is_object() && value.as_object().size() == 1 && value.find("$dshBlobEscape") != nullptr;
}

[[nodiscard]] bool valid_utf8(std::string_view text) {
  std::size_t i = 0;
  while (i < text.size()) {
    const unsigned char c = static_cast<unsigned char>(text[i]);
    if (c < 0x80) { ++i; continue; }
    std::size_t len = 0;
    unsigned int cp = 0;
    if ((c & 0xE0) == 0xC0) { len = 2; cp = c & 0x1F; }
    else if ((c & 0xF0) == 0xE0) { len = 3; cp = c & 0x0F; }
    else if ((c & 0xF8) == 0xF0) { len = 4; cp = c & 0x07; }
    else return false;
    if (i + len > text.size()) return false;
    for (std::size_t k = 1; k < len; ++k) {
      const unsigned char n = static_cast<unsigned char>(text[i + k]);
      if ((n & 0xC0) != 0x80) return false;
      cp = (cp << 6) | (n & 0x3F);
    }
    if ((len == 2 && cp < 0x80) || (len == 3 && cp < 0x800) || (len == 4 && cp < 0x10000) || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
    i += len;
  }
  return true;
}

[[nodiscard]] Json write_blob_text_impl(const std::string& text, const Json& home) {
  const std::string hash = dshfs::sha256_hex(text);
  const std::string file = blob_path(hash, home, true);
  std::error_code ec;
  const auto status = std::filesystem::symlink_status(file, ec);
  const bool exists = !ec && status.type() != std::filesystem::file_type::not_found;
  if (!exists) {
    dshfs::write_atomic(file, text);
  } else {
    struct stat info {};
    if (::lstat(file.c_str(), &info) != 0 || !S_ISREG(info.st_mode) || info.st_nlink != 1 ||
        static_cast<std::uint64_t>(info.st_size) != static_cast<std::uint64_t>(text.size())) {
      throw cppan::PortError{"Error", "Refusing invalid blob file: " + file};
    }
  }
  Json::Object out;
  out.emplace_back("$dshBlob", Json::string(hash));
  out.emplace_back("bytes", Json::real(static_cast<double>(text.size())));
  return Json::object(std::move(out));
}

[[nodiscard]] std::string read_blob_text_impl(const Json& ref, const Json& home) {
  if (ref.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading '$dshBlob')"};
  const Json* hash_field = ref.is_object() ? ref.find("$dshBlob") : nullptr;
  if (hash_field == nullptr || !hash_field->is_string()) throw cppan::PortError{"TypeError", "Invalid blob ref"};
  const std::string hash = hash_field->as_string();
  const std::string file = blob_path(hash, home, false);
  std::error_code ec;
  std::ifstream input(file, std::ios::binary);
  if (!input) throw cppan::PortError{"Error", "Blob " + hash + " is missing or unreadable"};
  std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const Json* bytes_field = ref.find("bytes");
  const double expected_bytes = bytes_field != nullptr && bytes_field->is_number() ? bytes_field->as_number() : -1;
  if (static_cast<double>(content.size()) != expected_bytes || dshfs::sha256_hex(content) != hash) {
    throw cppan::PortError{"Error", "Blob " + hash + " is corrupt"};
  }
  if (!valid_utf8(content)) throw cppan::PortError{"Error", "Blob " + hash + " is not valid UTF-8"};
  return content;
}

[[nodiscard]] Json list_blobs_impl(const Json& home) {
  Json::Array out;
  const std::string base = installation_home(home);
  const std::string root = dshfs::checked_data_path(base, "blobs", base);
  std::error_code ec;
  if (!std::filesystem::exists(root, ec)) return Json::array(std::move(out));
  if (!std::filesystem::is_directory(root, ec)) return Json::array(std::move(out));
  struct Entry { std::string hash; std::uint64_t bytes; };
  std::vector<Entry> entries;
  std::filesystem::directory_iterator it(root, ec);
  if (ec) return Json::array(std::move(out));
  std::vector<std::filesystem::directory_entry> prefixes;
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    prefixes.push_back(*it);
  }
  std::sort(prefixes.begin(), prefixes.end(), [](const auto& a, const auto& b) { return a.path().filename().string() < b.path().filename().string(); });
  for (const auto& prefix : prefixes) {
    const std::string prefix_name = prefix.path().filename().string();
    std::error_code pec;
    const auto pstatus = prefix.symlink_status(pec);
    if (pec || !valid_hex2(prefix_name) || !std::filesystem::is_directory(pstatus) || std::filesystem::is_symlink(pstatus)) continue;
    const std::string dir = dshfs::checked_data_path(root, prefix_name, base);
    std::error_code fec;
    std::filesystem::directory_iterator fit(dir, fec);
    if (fec) continue;
    std::vector<std::filesystem::directory_entry> files;
    for (; fit != std::filesystem::directory_iterator(); fit.increment(fec)) {
      if (fec) break;
      files.push_back(*fit);
    }
    std::sort(files.begin(), files.end(), [](const auto& a, const auto& b) { return a.path().filename().string() < b.path().filename().string(); });
    for (const auto& file : files) {
      const std::string name = file.path().filename().string();
      std::error_code sec;
      const auto sstatus = file.symlink_status(sec);
      if (sec || !valid_hash(name) || name.substr(0, 2) != prefix_name || !std::filesystem::is_regular_file(sstatus) || std::filesystem::is_symlink(sstatus)) continue;
      const std::string path = dshfs::checked_data_path(root, prefix_name + "/" + name, base);
      struct stat info {};
      if (::lstat(path.c_str(), &info) == 0 && S_ISREG(info.st_mode) && info.st_nlink == 1) {
        entries.push_back({name, static_cast<std::uint64_t>(info.st_size)});
      }
    }
  }
  std::sort(entries.begin(), entries.end(), [](const Entry& a, const Entry& b) { return a.hash < b.hash; });
  for (const Entry& entry : entries) {
    Json::Object item;
    item.emplace_back("hash", Json::string(entry.hash));
    item.emplace_back("bytes", Json::real(static_cast<double>(entry.bytes)));
    out.push_back(Json::object(std::move(item)));
  }
  return Json::array(std::move(out));
}

[[nodiscard]] Json encode_json_value(const Json& value, const Json& home, bool externalize) {
  if (value.is_string()) {
    if (!externalize || value.as_string().size() <= BLOB_THRESHOLD_BYTES) return value;
    return write_blob_text_impl(value.as_string(), home);
  }
  if (value.is_array()) {
    Json::Array out;
    for (const Json& item : value.as_array()) out.push_back(encode_json_value(item, home, externalize));
    return Json::array(std::move(out));
  }
  if (!value.is_object()) return value;
  Json::Object encoded;
  for (const auto& [key, item] : value.as_object()) encoded.emplace_back(key, encode_json_value(item, home, externalize));
  Json object_value = Json::object(std::move(encoded));
  if (is_blob_ref_value(object_value) || is_blob_escape_value(object_value)) {
    return Json::object({{"$dshBlobEscape", std::move(object_value)}});
  }
  return object_value;
}

[[nodiscard]] Json decode_json_value(const Json& value, const Json& home);

[[nodiscard]] Json decode_literal_object(const Json& payload, const Json& home) {
  if (!payload.is_object()) return decode_json_value(payload, home);
  Json::Object decoded;
  for (const auto& [key, item] : payload.as_object()) decoded.emplace_back(key, decode_json_value(item, home));
  return Json::object(std::move(decoded));
}

[[nodiscard]] Json decode_json_value(const Json& value, const Json& home) {
  if (value.is_string()) return value;
  if (value.is_array()) {
    Json::Array out;
    for (const Json& item : value.as_array()) out.push_back(decode_json_value(item, home));
    return Json::array(std::move(out));
  }
  if (!value.is_object()) return value;
  if (is_blob_ref_value(value)) return Json::string(read_blob_text_impl(value, home));
  if (is_blob_escape_value(value)) return decode_literal_object(*value.find("$dshBlobEscape"), home);
  Json::Object decoded;
  for (const auto& [key, item] : value.as_object()) decoded.emplace_back(key, decode_json_value(item, home));
  return Json::object(std::move(decoded));
}

}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> isBlobRef(const cppan::Json& value) {
  if (!value.is_object()) return Json::boolean(false);
  const Json::Object& fields = value.as_object();
  if (fields.size() != 2) return Json::boolean(false);
  const Json* hash = value.find("$dshBlob");
  const Json* bytes = value.find("bytes");
  if (hash == nullptr || bytes == nullptr) return Json::boolean(false);
  if (!hash->is_string() || !valid_hash(hash->as_string())) return Json::boolean(false);
  if (!bytes->is_number()) return Json::boolean(false);
  const double count = bytes->as_number();
  if (!std::isfinite(count) || std::trunc(count) != count || count <= 0.0 || count > 9007199254740991.0) {
    return Json::boolean(false);
  }
  return Json::boolean(true);
}

[[nodiscard]] cppan::Result<cppan::Json> writeBlobText(std::string_view text, const cppan::Json& home) {
  try {
    return write_blob_text_impl(std::string(text), home);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::string> readBlobText(const cppan::Json& ref, const cppan::Json& home) {
  try {
    return read_blob_text_impl(ref, home);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> listBlobs(const cppan::Json& home) {
  try {
    return list_blobs_impl(home);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> blobStats(const cppan::Json& home) {
  try {
    const Json entries = list_blobs_impl(home);
    double bytes = 0.0;
    for (const Json& entry : entries.as_array()) {
      const Json* b = entry.find("bytes");
      if (b != nullptr && b->is_number()) bytes += b->as_number();
    }
    Json::Object out;
    out.emplace_back("count", Json::real(static_cast<double>(entries.as_array().size())));
    out.emplace_back("bytes", Json::real(bytes));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<bool> removeBlob(std::string_view hash, const cppan::Json& home) {
  try {
    const std::string file = blob_path(std::string(hash), home, false);
    struct stat info {};
    if (::lstat(file.c_str(), &info) != 0) return false;
    if (!S_ISREG(info.st_mode) || info.st_nlink != 1) {
      return cppan::unexpected(cppan::PortError{"Error", "Refusing invalid blob file: " + file});
    }
    std::error_code ec;
    std::filesystem::remove(file, ec);
    if (ec) return cppan::unexpected(cppan::PortError{"Error", ec.message()});
    return true;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> externalizeJsonStrings(const cppan::Json& value, const cppan::Json& home, const cppan::Json& options) {
  (void)options;
  try {
    return encode_json_value(value, home, true);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> hydrateBlobRefs(const cppan::Json& value, const cppan::Json& home) {
  try {
    return decode_json_value(value, home);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  const std::uint64_t part = std::hash<std::string_view>{}(text);
  hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
}
[[nodiscard]] bool isBlobRefFast(const cppan::Json& value) {
  if (!value.is_object()) return false;
  auto built = isBlobRef(value); if (!built.has_value()) throw built.error(); return built->is_bool() && built->as_bool();
}
[[nodiscard]] const cppan::Json* writeBlobTextFast(std::string_view text, const cppan::Json& home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(text, hash); hash_json_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = writeBlobText(text, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] std::string_view readBlobTextFast(const cppan::Json& ref, const cppan::Json& home) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(ref, hash); hash_json_value(home, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = readBlobText(ref, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] const cppan::Json* listBlobsFast(const cppan::Json& home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = listBlobs(home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* blobStatsFast(const cppan::Json& home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = blobStats(home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] bool removeBlobFast(std::string_view hash, const cppan::Json& home) {
  const cppan::Result<bool> built = removeBlob(hash, home); if (!built.has_value()) throw built.error(); return *built;
}
[[nodiscard]] const cppan::Json* externalizeJsonStringsFast(const cppan::Json& value, const cppan::Json& home, const cppan::Json& options) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(value, hash); hash_json_value(home, hash); hash_json_value(options, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = externalizeJsonStrings(value, home, options); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* hydrateBlobRefsFast(const cppan::Json& value, const cppan::Json& home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(value, hash); hash_json_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = hydrateBlobRefs(value, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
}  // namespace blobs
