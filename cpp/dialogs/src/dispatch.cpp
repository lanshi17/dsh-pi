// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import dialogs;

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
  registry.add("targetLabel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("targetLabel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "targetLabel", 0);
    return cppan::encode_result(dialogs::targetLabel(arg0));
  });

  registry.add("compactTargetLabel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("compactTargetLabel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "compactTargetLabel", 0);
    return cppan::encode_result(dialogs::compactTargetLabel(arg0));
  });

  registry.add("targetReasoningLabel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("targetReasoningLabel", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "targetReasoningLabel", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "targetReasoningLabel", 1);
    return cppan::encode_result(dialogs::targetReasoningLabel(arg0, arg1));
  });

  registry.add("formatDiagnosticNumber", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatDiagnosticNumber", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatDiagnosticNumber", 0);
    return cppan::encode_result(dialogs::formatDiagnosticNumber(arg0));
  });

  registry.add("formatResumeTimestamp", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatResumeTimestamp", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatResumeTimestamp", 0);
    return cppan::encode_result(dialogs::formatResumeTimestamp(arg0));
  });

  registry.add("formatDiagnosticTime", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatDiagnosticTime", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatDiagnosticTime", 0);
    return cppan::encode_result(dialogs::formatDiagnosticTime(arg0));
  });

  registry.add("formatDiagnosticCount", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatDiagnosticCount", args.size(), 2, 2);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatDiagnosticCount", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "formatDiagnosticCount", 1);
    return cppan::encode_result(dialogs::formatDiagnosticCount(arg0, arg1));
  });

}
