// Port of src.evolution.tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module tool;
namespace tool {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> routeFromAgent(const cppan::Json& agent) {
  (void)agent;
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> createEvolutionTool(const cppan::Json& context) {
  (void)context;
  const std::string description =
    "Inspect and drive the dsh-pi self-evolution service: status, targets (system prompts, prompt commands, skill library skills), "
    "signals from SkillRegistry, list/show candidates, propose a pending candidate from the current target (optionally with feedback and scope), "
    "and evaluate a candidate with the configured evaluator. Approval, rejection, apply and rollback are operator-only via /dsh evolve; "
    "the model cannot approve or publish its own candidates.";
  Json::Array actions;
  for (const char* action : {"status", "targets", "signals", "list", "show", "propose", "evaluate"}) actions.push_back(Json::string(action));
  Json::Array scopes = {Json::string("project"), Json::string("user")};
  Json properties = Json::object({
    {"action", Json::object({{"type", Json::string("string")}, {"enum", Json::array(std::move(actions))}, {"description", Json::string("status, targets, signals, list, show, propose, or evaluate")}})},
    {"id", Json::object({{"type", Json::string("string")}, {"description", Json::string("Candidate id for show/evaluate.")}})},
    {"target", Json::object({{"type", Json::string("string")}, {"description", Json::string("Target id for propose, e.g. prompt:persona, command:project:review, or skill:my-skill.")}})},
    {"feedback", Json::object({{"type", Json::string("string")}, {"description", Json::string("Optional feedback passed to the optimizer for propose.")}})},
    {"scope", Json::object({{"type", Json::string("string")}, {"enum", Json::array(std::move(scopes))}, {"description", Json::string("Override write scope for prompt candidates.")}})}});
  Json parameters = Json::object({
    {"type", Json::string("object")},
    {"properties", std::move(properties)},
    {"required", Json::array({Json::string("action")})},
    {"additionalProperties", Json::boolean(false)}});
  Json output = Json::object({
    {"schema", Json::object({{"type", Json::string("string")}})},
    {"render", opaque_function()}});
  return Json::object({
    {"name", Json::string("dsh_evolve")},
    {"description", Json::string(description)},
    {"parameters", std::move(parameters)},
    {"output", std::move(output)},
    {"execute", opaque_function()}});
}
[[nodiscard]] cppan::Result<cppan::Json> registerEvolutionTool(const cppan::Json& tools, const cppan::Json& context) {
  (void)tools;
  if (context.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'logger')"));
  const Json* logger = context.is_object() ? context.find("logger") : nullptr;
  if (logger == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'warn')"));
  if (logger->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'warn')"));
  if (logger->is_object()) {
    const Json* warn = logger->find("warn");
    if (warn != nullptr && !warn->is_null()) return cppan::unexpected(type_error("logger.warn is not a function"));
  }
  return opaque_undefined();
}
void routeFromAgentFast(const cppan::Json& agent) { (void)agent; }
[[nodiscard]] const cppan::Json* createEvolutionToolFast(const cppan::Json& context) {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createEvolutionTool(cppan::Json());
    return built.has_value() ? *built : cppan::Json::null();
  }();
  (void)context;
  return &value;
}
void registerEvolutionToolFast(const cppan::Json& tools, const cppan::Json& context) {
  (void)tools;
  if (context.is_null()) throw type_error("Cannot read properties of null (reading 'logger')");
  const Json* logger = context.is_object() ? context.find("logger") : nullptr;
  if (logger == nullptr) throw type_error("Cannot read properties of undefined (reading 'warn')");
  if (logger->is_null()) throw type_error("Cannot read properties of null (reading 'warn')");
  if (logger->is_object()) {
    const Json* warn = logger->find("warn");
    if (warn != nullptr && !warn->is_null()) throw type_error("logger.warn is not a function");
  }
}
}  // namespace tool
