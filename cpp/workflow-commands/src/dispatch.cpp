// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import workflow_commands;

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
  registry.add("isWorkflowCommand", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isWorkflowCommand", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isWorkflowCommand", 0);
    return cppan::encode_result(workflow_commands::isWorkflowCommand(arg0));
  });

  registry.add("workflowPrompt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("workflowPrompt", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "workflowPrompt", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "workflowPrompt", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "workflowPrompt", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "workflowPrompt", 3);
    return cppan::encode_result(workflow_commands::workflowPrompt(arg0, arg1, arg2, arg3));
  });

  registry.add("workflowPreflight", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("workflowPreflight", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "workflowPreflight", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "workflowPreflight", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "workflowPreflight", 2);
    return cppan::encode_result(workflow_commands::workflowPreflight(arg0, arg1, arg2));
  });

}
