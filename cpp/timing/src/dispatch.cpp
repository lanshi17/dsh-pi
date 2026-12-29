// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import timing;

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
  registry.add("openTurn", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("openTurn", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "openTurn", 0);
    return cppan::encode_result(timing::openTurn(arg0));
  });

  registry.add("activityFrame", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("activityFrame", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "activityFrame", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "activityFrame", 1);
    const auto arg2 = cppan::decode<double>(args.at(2), "activityFrame", 2);
    return cppan::encode_result(timing::activityFrame(arg0, arg1, arg2));
  });

  registry.add("openStepPhase", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("openStepPhase", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "openStepPhase", 0);
    return cppan::encode_result(timing::openStepPhase(arg0));
  });

  registry.add("runningPhaseGlyph", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("runningPhaseGlyph", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "runningPhaseGlyph", 0);
    const auto arg1 = cppan::decode<bool>(args.at(1), "runningPhaseGlyph", 1);
    const auto arg2 = cppan::decode<bool>(args.at(2), "runningPhaseGlyph", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "runningPhaseGlyph", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "runningPhaseGlyph", 4);
    return cppan::encode_result(timing::runningPhaseGlyph(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("pulseLevel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pulseLevel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "pulseLevel", 0);
    return cppan::encode_result(timing::pulseLevel(arg0));
  });

  registry.add("fadeGlyph", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 6) bad_arity("fadeGlyph", args.size(), 6, 6);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "fadeGlyph", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "fadeGlyph", 1);
    const auto arg2 = cppan::decode<bool>(args.at(2), "fadeGlyph", 2);
    const auto arg3 = cppan::decode<bool>(args.at(3), "fadeGlyph", 3);
    const auto arg4 = cppan::decode<double>(args.at(4), "fadeGlyph", 4);
    const auto arg5 = cppan::decode<bool>(args.at(5), "fadeGlyph", 5);
    return cppan::encode_result(timing::fadeGlyph(arg0, arg1, arg2, arg3, arg4, arg5));
  });

  registry.add("formatStatusDuration", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatStatusDuration", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatStatusDuration", 0);
    return cppan::encode_result(timing::formatStatusDuration(arg0));
  });

  registry.add("formatTimingTotals", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatTimingTotals", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatTimingTotals", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatTimingTotals", 1);
    return cppan::encode_result(timing::formatTimingTotals(arg0, arg1));
  });

  registry.add("formatQueuedStatus", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatQueuedStatus", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatQueuedStatus", 0);
    return cppan::encode_result(timing::formatQueuedStatus(arg0));
  });

  registry.add("formatCompletionTime", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatCompletionTime", args.size(), 2, 2);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatCompletionTime", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "formatCompletionTime", 1);
    return cppan::encode_result(timing::formatCompletionTime(arg0, arg1));
  });

}
