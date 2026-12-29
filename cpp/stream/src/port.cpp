// Port of src.providers.stream (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <initializer_list>
#include <regex>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module stream;
namespace stream {
namespace {
using cppan::Json;
constexpr auto ICASE = std::regex_constants::icase;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::string number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  if (std::floor(value) == value && std::fabs(value) < 1e21) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", value); return buf; }
  char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value); return buf;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_string(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] bool contains(const std::vector<std::string_view>& values, std::string_view value) {
  for (std::string_view item : values) if (item == value) return true;
  return false;
}
[[nodiscard]] std::string lower_copy(std::string_view text) {
  std::string out(text);
  for (char& ch : out) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
  return out;
}
[[nodiscard]] bool has_any(std::string_view lower, std::initializer_list<std::string_view> needles) {
  for (const std::string_view needle : needles) if (lower.find(needle) != std::string_view::npos) return true;
  return false;
}
[[nodiscard]] bool quota_exceeded(std::string_view detail) {
  static const std::regex p1(R"RE(\binsufficient[\s_-]+(?:quota|balance|credits?)\b)RE", ICASE);
  static const std::regex p2(R"RE(\b(?:quota|usage[\s_-]+limit)[\s_-]+(?:exceeded|exhausted|reached)\b)RE", ICASE);
  static const std::regex p3(R"RE(\bexceed(?:ed|s)?[\s_-]+(?:(?:your|the)[\s_-]+)?(?:current[\s_-]+)?quota\b)RE", ICASE);
  static const std::regex p4(R"RE(\b(?:balance|credits?)[\s_-]+(?:exhausted|depleted)\b)RE", ICASE);
  static const std::regex p5(R"RE(\bout[\s_-]+of[\s_-]+(?:credits?|budget)\b)RE", ICASE);
  const std::string lower = lower_copy(detail);
  if (!has_any(lower, {"quota", "balance", "credit", "budget", "usage", "limit"})) return false;
  const std::string text(detail);
  return std::regex_search(text, p1) || std::regex_search(text, p2) || std::regex_search(text, p3) ||
         std::regex_search(text, p4) || std::regex_search(text, p5);
}
[[nodiscard]] bool context_exceeded(std::string_view detail) {
  static const std::regex s1(R"RE((?:^|[^a-z0-9])context[\s_-](?:length|window)[\s_-](?:exceed(?:ed|s)?|overflow(?:ed)?|limit[\s_-]exceeded)(?:$|[^a-z0-9]))RE", ICASE);
  static const std::regex s2(R"RE(\b(?:maximum|max)(?:\s+(?:allowed|supported))?\s+context\s+(?:length|window)\b)RE", ICASE);
  static const std::regex s3(R"RE(\b(?:request|prompt|input|messages?)\s+(?:is\s+|are\s+)?too\s+(?:large|long)\s+for\s+(?:(?:this|the)\s+)?(?:model(?:'s)?\s+)?context(?:\s+window)?\b)RE", ICASE);
  static const std::regex s4(R"RE(\b(?:input|prompt|request)\s+(?:is\s+)?too\s+(?:long|large)\s+for\s+(?:this|the)\s+model\b)RE", ICASE);
  static const std::regex s5(R"RE(\b(?:input|prompt|request|messages?)\b.{0,40}\b(?:exceed(?:s|ed)?|overflows?|is\s+larger\s+than)\b.{0,40}\b(?:the\s+)?(?:model(?:'s)?\s+)?context(?:\s+(?:length|window))?\b)RE", ICASE);
  const std::string lower = lower_copy(detail);
  if (!has_any(lower, {"context", "model"})) return false;
  const std::string text(detail);
  return std::regex_search(text, s1) || std::regex_search(text, s2) || std::regex_search(text, s3) ||
         std::regex_search(text, s4) || std::regex_search(text, s5);
}
[[nodiscard]] bool rate_limit_text(std::string_view detail) {
  static const std::regex r1(R"RE(rate[\s_-]*limit|too[\s_-]+many[\s_-]+requests|\b429\b)RE", ICASE);
  if (detail.find("限流") != std::string_view::npos) return true;
  if (!has_any(lower_copy(detail), {"rate", "limit", "request", "429"})) return false;
  return std::regex_search(std::string(detail), r1);
}
[[nodiscard]] bool server_text(std::string_view detail) {
  static const std::regex r1(R"RE(overload(?:ed)?|server[\s_-]+is[\s_-]+busy|system[\s_-]+busy|service[\s_-]+unavailable|temporarily[\s_-]+unavailable|queue(?:d|ing)?|capacity)RE", ICASE);
  if (detail.find("繁忙") != std::string_view::npos || detail.find("排队") != std::string_view::npos ||
      detail.find("过载") != std::string_view::npos) return true;
  if (!has_any(lower_copy(detail), {"overload", "server", "busy", "system", "service", "unavailable", "queue", "capacity"})) return false;
  return std::regex_search(std::string(detail), r1);
}
[[nodiscard]] std::string error_chain(const Json& error) {
  if (error.is_object()) {
    const Json* message = error.find("message");
    if (message != nullptr && message->is_string()) return message->as_string();
    return "[object Object]";
  }
  return js_string(&error);
}
[[nodiscard]] std::string with_code(const std::string& base, std::string_view code) {
  if (code.empty() || base.find(code) != std::string::npos) return base;
  return base + " (" + std::string(code) + ")";
}
[[nodiscard]] bool aborted_truthy(const Json& aborted) {
  if (aborted.is_null()) return false;
  if (aborted.is_bool()) return aborted.as_bool();
  if (aborted.is_number()) return aborted.as_number() != 0.0 && !std::isnan(aborted.as_number());
  if (aborted.is_string()) return !aborted.as_string().empty();
  return true;
}
}  // namespace
[[nodiscard]] RetryAfterResult parseRetryAfterMsFast(const cppan::Json& headers) {
  if (headers.is_null()) return {true, false, 0.0, nullptr, nullptr};
  return {false, false, 0.0, "TypeError", "headers?.get is not a function"};
}

[[nodiscard]] cppan::Result<cppan::Json> parseRetryAfterMs(const cppan::Json& headers) {
  const RetryAfterResult fast = parseRetryAfterMsFast(headers);
  if (!fast.ok) return cppan::unexpected(cppan::PortError{fast.error_type, fast.error_message});
  if (!fast.present) return opaque_undefined();
  return Json::real(fast.ms);
}

[[nodiscard]] HttpFailureResult classifyHttpFailureFast(double status, std::string_view message,
                                                        const cppan::Json& detail,
                                                        const cppan::Json& headers) {
  std::string code;
  const char* error_type = nullptr;
  const char* error_message = nullptr;
  if (status == 401.0 || status == 403.0) code = "AUTH";
  else {
    const std::string detail_text = detail.is_null() ? "null" : js_string(&detail);
    if (quota_exceeded(detail_text) || status == 402.0) code = "QUOTA";
    else if (status == 429.0) code = "RATE_LIMIT";
    else if (context_exceeded(detail_text)) code = "CONTEXT_WINDOW_EXCEEDED";
    else if (status == 400.0 || status == 413.0 || status == 422.0) code = "INVALID_REQUEST";
    else if (status == 408.0 || status == 504.0) code = "TIMEOUT";
    else if (status >= 500.0) code = "SERVER";
    else code = "HTTP_" + number_text(status);
  }
  const RetryAfterResult retry = parseRetryAfterMsFast(headers);
  if (!retry.ok) {
    error_type = retry.error_type;
    error_message = retry.error_message;
  }
  return {std::move(code), message, status, error_type, error_message};
}

[[nodiscard]] cppan::Result<cppan::Json> classifyHttpFailure(double status, std::string_view message,
                                                             const cppan::Json& detail,
                                                             const cppan::Json& headers) {
  HttpFailureResult fast = classifyHttpFailureFast(status, message, detail, headers);
  if (fast.error_type != nullptr) {
    return cppan::unexpected(cppan::PortError{fast.error_type, fast.error_message});
  }
  return Json::object({{"code", Json::string(std::move(fast.code))},
                       {"message", Json::string(std::string(fast.message))},
                       {"status", Json::real(fast.status)}});
}

[[nodiscard]] FailureDetail classifyFailureDetailFast(std::string_view detail) {
  if (quota_exceeded(detail)) return FailureDetail::Quota;
  if (rate_limit_text(detail)) return FailureDetail::RateLimit;
  if (context_exceeded(detail)) return FailureDetail::ContextWindowExceeded;
  if (server_text(detail)) return FailureDetail::Server;
  return FailureDetail::None;
}

[[nodiscard]] cppan::Result<cppan::Json> classifyFailureDetail(std::string_view detail) {
  switch (classifyFailureDetailFast(detail)) {
    case FailureDetail::Quota: return Json::string("QUOTA");
    case FailureDetail::RateLimit: return Json::string("RATE_LIMIT");
    case FailureDetail::ContextWindowExceeded: return Json::string("CONTEXT_WINDOW_EXCEEDED");
    case FailureDetail::Server: return Json::string("SERVER");
    case FailureDetail::None: break;
  }
  return opaque_undefined();
}

[[nodiscard]] ProviderFailureResult classifyProviderFailureFast(const cppan::Json& error,
                                                                const cppan::Json& aborted) {
  if (aborted_truthy(aborted)) {
    return {"ABORTED", js_string(&error)};
  }
  const std::string base_message = error_chain(error);
  static const std::vector<std::string_view> timeout_codes = {"ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"};
  static const std::vector<std::string_view> transport_codes = {
    "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
    "ENETDOWN", "ERR_SOCKET_CLOSED", "ERR_SOCKET_TIMEOUT", "ERR_TLS_HANDSHAKE_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT",
    "UND_ERR_CLOSED", "UND_ERR_ABORTED", "UND_ERR_INFO"};
  const Json* current = &error;
  for (int depth = 0; depth < 8 && current != nullptr && current->is_object(); ++depth) {
    const Json* name_field = current->find("name");
    const Json* code_field = current->find("code");
    const std::string name = name_field != nullptr && name_field->is_string() ? name_field->as_string() : "";
    const std::string code = code_field != nullptr && code_field->is_string() ? code_field->as_string() : "";
    if (name == "TimeoutError" || contains(timeout_codes, code)) {
      return {"TIMEOUT", with_code(base_message, code)};
    }
    if (contains(transport_codes, code) || code.starts_with("ERR_TLS_") || code.starts_with("UND_ERR_")) {
      return {"TRANSPORT", with_code(base_message, code)};
    }
    current = current->find("cause");
  }
  static const std::regex timeout_re(R"RE(\btime(?:d)?\s*out\b|timeout)RE", ICASE);
  static const std::regex transport_ci(R"RE(\b(?:fetch failed|connection error|socket disconnected|other side closed|premature close|terminated)\b)RE", ICASE);
  static const std::regex transport_cs(R"RE(\b(?:ECONN[A-Z]+|ENOTFOUND|EAI_AGAIN|EPIPE|TLS connection)\b)RE");
  const std::string base_lower = lower_copy(base_message);
  if (base_lower.find("time") != std::string::npos && std::regex_search(base_message, timeout_re)) {
    return {"TIMEOUT", base_message};
  }
  if (has_any(base_lower, {"fetch", "connect", "socket", "closed", "premature", "terminat", "econn", "enotfound", "eai_again", "epipe", "tls"}) &&
      (std::regex_search(base_message, transport_ci) || std::regex_search(base_message, transport_cs))) {
    return {"TRANSPORT", base_message};
  }
  return {"INVALID_RESPONSE", base_message};
}

[[nodiscard]] cppan::Result<cppan::Json> classifyProviderFailure(const cppan::Json& error, const cppan::Json& aborted) {
  ProviderFailureResult fast = classifyProviderFailureFast(error, aborted);
  return Json::object({{"code", Json::string(std::string(fast.code))},
                       {"message", Json::string(std::move(fast.message))}});
}
}  // namespace stream
