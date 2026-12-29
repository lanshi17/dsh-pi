// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import supervisor_command;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("parseSupervisorArgs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseSupervisorArgs", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseSupervisorArgs", 0);
    return cppan::encode_result(supervisor_command::parseSupervisorArgs(arg0));
  });

  registry.add("planPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("planPrompt", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "planPrompt", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "planPrompt", 1);
    return cppan::encode_result(supervisor_command::planPrompt(arg0, arg1));
  });

  registry.add("parseSupervisorPlan", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("parseSupervisorPlan", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseSupervisorPlan", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "parseSupervisorPlan", 1);
    return cppan::encode_result(supervisor_command::parseSupervisorPlan(arg0, arg1));
  });

  registry.add("sanitizeWorkerName", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sanitizeWorkerName", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sanitizeWorkerName", 0);
    return cppan::encode_result(supervisor_command::sanitizeWorkerName(arg0));
  });

  registry.add("workerBrief", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("workerBrief", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "workerBrief", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "workerBrief", 1);
    return cppan::encode_result(supervisor_command::workerBrief(arg0, arg1));
  });

  registry.add("resultText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("resultText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resultText", 0);
    return cppan::encode_result(supervisor_command::resultText(arg0));
  });

  registry.add("formatSupervisorReport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatSupervisorReport", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatSupervisorReport", 0);
    return cppan::encode_result(supervisor_command::formatSupervisorReport(arg0));
  });

}
