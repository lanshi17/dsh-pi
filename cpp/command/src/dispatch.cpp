// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import command;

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
  registry.add("formatTargets", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatTargets", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatTargets", 0);
    return cppan::encode_result(command::formatTargets(arg0));
  });

  registry.add("formatSignals", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatSignals", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatSignals", 0);
    return cppan::encode_result(command::formatSignals(arg0));
  });

  registry.add("formatCandidateSummary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatCandidateSummary", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatCandidateSummary", 0);
    return cppan::encode_result(command::formatCandidateSummary(arg0));
  });

  registry.add("formatCandidateList", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatCandidateList", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatCandidateList", 0);
    return cppan::encode_result(command::formatCandidateList(arg0));
  });

  registry.add("formatCandidateDetails", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatCandidateDetails", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatCandidateDetails", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatCandidateDetails", 1);
    return cppan::encode_result(command::formatCandidateDetails(arg0, arg1));
  });

  registry.add("formatAutoStatus", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatAutoStatus", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatAutoStatus", 0);
    return cppan::encode_result(command::formatAutoStatus(arg0));
  });

  registry.add("formatCycleReport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatCycleReport", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatCycleReport", 0);
    return cppan::encode_result(command::formatCycleReport(arg0));
  });

}
