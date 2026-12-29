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
void append_number_text(std::string& out, double value) {
  if (std::isnan(value)) { out.append("NaN"); return; }
  if (std::isinf(value)) { out.append(value < 0 ? "-Infinity" : "Infinity"); return; }
  if (value == 0.0) { out.push_back('0'); return; }
  if (std::trunc(value) == value && std::fabs(value) <= 1000000.0) {
    const long long integer = static_cast<long long>(value);
    char small[24];
    char* cursor = small + sizeof(small);
    unsigned long long magnitude = integer < 0 ? static_cast<unsigned long long>(-integer)
                                               : static_cast<unsigned long long>(integer);
    do {
      *--cursor = static_cast<char>('0' + magnitude % 10ULL);
      magnitude /= 10ULL;
    } while (magnitude != 0ULL);
    if (integer < 0) *--cursor = '-';
    out.append(cursor, small + sizeof(small) - cursor);
    return;
  }
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) out.append(buffer, result.ptr);
  else out.append("NaN");
}
void append_value_text(std::string& out, const Json* value) {
  if (value == nullptr) { out.append("undefined"); return; }
  if (value->is_null()) { out.append("null"); return; }
  if (value->is_bool()) { out.append(value->as_bool() ? "true" : "false"); return; }
  if (value->is_string()) { out.append(value->as_string()); return; }
  if (value->is_number()) { append_number_text(out, value->as_number()); return; }
  if (value->is_array()) {
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (item.is_null()) continue;
      if (!first) out.push_back(',');
      first = false;
      append_value_text(out, &item);
    }
    return;
  }
  out.append("[object Object]");
}
[[nodiscard]] std::string_view formatMaintenanceFast(const cppan::Json& report) {
  static thread_local std::string storage;
  const Json* integrity = required_join(report);
  storage.clear();
  storage.reserve(192);
  storage.append("SQLite integrity: ");
  const std::size_t before_integrity = storage.size();
  bool first_integrity = true;
  for (const Json& item : integrity->as_array()) {
    if (item.is_null()) continue;
    if (!first_integrity) storage.append(", ");
    first_integrity = false;
    append_value_text(storage, &item);
  }
  if (storage.size() == before_integrity) storage.append("unknown");
  const Json* foreign = nullptr;
  const Json* checkpoint = nullptr;
  const Json* blobs = nullptr;
  const Json* cleanup = nullptr;
  for (const auto& [name, value] : report.as_object()) {
    if (name.empty()) continue;
    if (name[0] == 'f' && name == "foreignKeyViolations") foreign = &value;
    else if (name[0] == 'c' && name == "checkpoint") checkpoint = &value;
    else if (name[0] == 'b' && name == "blobs") blobs = &value;
    else if (name[0] == 'c' && name == "cleanupSkipped") cleanup = &value;
  }
  if (js_truthy(foreign)) {
    storage.append(" · ");
    append_value_text(storage, foreign);
    storage.append(" foreign key violation(s)");
  }
  if (checkpoint == nullptr) throw type_error("Cannot read properties of undefined (reading 'checkpointed')");
  if (checkpoint->is_null()) throw type_error("Cannot read properties of null (reading 'checkpointed')");
  const Json* checkpointed = nullptr;
  const Json* log = nullptr;
  const Json* busy = nullptr;
  if (checkpoint->is_object()) {
    for (const auto& [name, value] : checkpoint->as_object()) {
      if (name.empty()) continue;
      if (name[0] == 'c' && name == "checkpointed") checkpointed = &value;
      else if (name[0] == 'l' && name == "log") log = &value;
      else if (name[0] == 'b' && name == "busy") busy = &value;
    }
  }
  storage.append("\nWAL checkpoint: ");
  append_value_text(storage, checkpointed);
  storage.push_back('/');
  append_value_text(storage, log);
  storage.append(" pages");
  if (js_truthy(busy)) storage.append(" (busy)");
  if (blobs == nullptr) throw type_error("Cannot read properties of undefined (reading 'total')");
  if (blobs->is_null()) throw type_error("Cannot read properties of null (reading 'total')");
  const Json* total = nullptr;
  const Json* bytes = nullptr;
  const Json* referenced = nullptr;
  const Json* removed = nullptr;
  const Json* removed_bytes = nullptr;
  if (blobs->is_object()) {
    for (const auto& [name, value] : blobs->as_object()) {
      if (name.empty()) continue;
      if (name[0] == 't' && name == "total") total = &value;
      else if (name[0] == 'b' && name == "bytes") bytes = &value;
      else if (name[0] == 'r' && name == "referenced") referenced = &value;
      else if (name[0] == 'r' && name == "removed") removed = &value;
      else if (name[0] == 'r' && name == "removedBytes") removed_bytes = &value;
    }
  }
  storage.append("\nBlobs: ");
  append_value_text(storage, total);
  storage.append(" (");
  append_value_text(storage, bytes);
  storage.append(" B) · referenced ");
  append_value_text(storage, referenced);
  storage.append(" · removed ");
  append_value_text(storage, removed);
  storage.append(" (");
  append_value_text(storage, removed_bytes);
  storage.append(" B)");
  if (cleanup != nullptr) {
    storage.append("\nBlob cleanup skipped: ");
    append_value_text(storage, cleanup);
  }
  return storage;
}
}  // namespace maintenance
