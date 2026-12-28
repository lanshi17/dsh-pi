// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import handoff;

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
  registry.add("handoffFileFromEnv", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("handoffFileFromEnv", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "handoffFileFromEnv", 0);
    return cppan::encode_result(handoff::handoffFileFromEnv(arg0));
  });

  registry.add("writeRestoreHandoff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeRestoreHandoff", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeRestoreHandoff", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "writeRestoreHandoff", 1);
    return cppan::encode_result(handoff::writeRestoreHandoff(arg0, arg1));
  });

  registry.add("writeResumeHandoff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeResumeHandoff", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeResumeHandoff", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeResumeHandoff", 1);
    return cppan::encode_result(handoff::writeResumeHandoff(arg0, arg1));
  });

  registry.add("writeNewSessionHandoff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeNewSessionHandoff", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeNewSessionHandoff", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "writeNewSessionHandoff", 1);
    return cppan::encode_result(handoff::writeNewSessionHandoff(arg0, arg1));
  });

  registry.add("writeUpdateHandoff", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeUpdateHandoff", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeUpdateHandoff", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeUpdateHandoff", 1);
    return cppan::encode_result(handoff::writeUpdateHandoff(arg0, arg1));
  });

}
