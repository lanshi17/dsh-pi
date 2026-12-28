// Port of src.storage.blobs (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module blobs;
namespace blobs {
namespace {
using cppan::Json;
[[nodiscard]] bool valid_hash(std::string_view hash) {
  if (hash.size() != 64) return false;
  for (char ch : hash) {
    if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
  }
  return true;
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
}  // namespace blobs
