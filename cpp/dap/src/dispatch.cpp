// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import dap;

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
  registry.add("dapConfigPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("dapConfigPath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "dapConfigPath", 0);
    return cppan::encode_result(dap::dapConfigPath(arg0));
  });

  registry.add("parseDapConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseDapConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseDapConfig", 0);
    return cppan::encode_result(dap::parseDapConfig(arg0));
  });

  registry.add("readDapConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readDapConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readDapConfig", 0);
    return cppan::encode_result(dap::readDapConfig(arg0));
  });

  registry.add("resolveAdapter", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("resolveAdapter", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolveAdapter", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "resolveAdapter", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "resolveAdapter", 2);
    return cppan::encode_result(dap::resolveAdapter(arg0, arg1, arg2));
  });

  registry.add("formatThreads", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatThreads", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatThreads", 0);
    return cppan::encode_result(dap::formatThreads(arg0));
  });

  registry.add("formatStack", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatStack", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatStack", 0);
    return cppan::encode_result(dap::formatStack(arg0));
  });

  registry.add("formatVariables", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatVariables", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "formatVariables", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatVariables", 1);
    return cppan::encode_result(dap::formatVariables(arg0, arg1));
  });

  registry.add("formatEvaluate", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatEvaluate", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatEvaluate", 0);
    return cppan::encode_result(dap::formatEvaluate(arg0));
  });

  registry.add("formatBreakpoints", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatBreakpoints", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatBreakpoints", 0);
    return cppan::encode_result(dap::formatBreakpoints(arg0));
  });

  registry.add("formatStop", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatStop", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatStop", 0);
    return cppan::encode_result(dap::formatStop(arg0));
  });

}
