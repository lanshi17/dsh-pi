// Port of src.storage.data.maintenance (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module maintenance;
namespace maintenance {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] bool js_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] const Json* required_join(const Json& report) {
  if (report.is_null()) throw type_error("Cannot read properties of null (reading 'integrity')");
  const Json* integrity = field(report, "integrity");
  if (integrity == nullptr) throw type_error("Cannot read properties of undefined (reading 'join')");
  if (integrity->is_null()) throw type_error("Cannot read properties of null (reading 'join')");
  if (!integrity->is_array()) throw type_error("report.integrity.join is not a function");
  return integrity;
}
[[nodiscard]] std::string join_integrity(const Json& integrity) {
  std::string out;
  for (std::size_t i = 0; i < integrity.as_array().size(); ++i) {
    if (i != 0) out += ", ";
    const Json& item = integrity.as_array()[i];
    if (item.is_null()) continue;
    out += js_string(&item);
  }
  if (out.empty()) return "unknown";
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatMaintenance(const cppan::Json& report) {
  try {
    const Json* integrity = required_join(report);
    const std::string joined = join_integrity(*integrity);
    const Json* foreign = field(report, "foreignKeyViolations");
    std::string first = "SQLite integrity: " + joined;
    if (js_truthy(foreign)) first += " · " + js_string(foreign) + " foreign key violation(s)";
    const Json* checkpoint = field(report, "checkpoint");
    if (checkpoint == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'checkpointed')"));
    if (checkpoint->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'checkpointed')"));
    const Json* checkpointed = field(*checkpoint, "checkpointed");
    const Json* log = field(*checkpoint, "log");
    const Json* busy = field(*checkpoint, "busy");
    const std::string second = "WAL checkpoint: " + js_string(checkpointed) + "/" + js_string(log) + " pages" +
                               (js_truthy(busy) ? " (busy)" : "");
    const Json* blobs = field(report, "blobs");
    if (blobs == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'total')"));
    if (blobs->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'total')"));
    const Json* total = field(*blobs, "total");
    const Json* bytes = field(*blobs, "bytes");
    const Json* referenced = field(*blobs, "referenced");
    const Json* removed = field(*blobs, "removed");
    const Json* removed_bytes = field(*blobs, "removedBytes");
    const std::string third = "Blobs: " + js_string(total) + " (" + js_string(bytes) + " B) · referenced " +
                              js_string(referenced) + " · removed " + js_string(removed) + " (" +
                              js_string(removed_bytes) + " B)";
    std::string out = first + "\n" + second + "\n" + third;
    const Json* cleanup = field(report, "cleanupSkipped");
    if (cleanup != nullptr) out += "\nBlob cleanup skipped: " + js_string(cleanup);
    return out;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace maintenance
