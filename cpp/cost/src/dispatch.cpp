// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import cost;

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
  registry.add("readPricing", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readPricing", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readPricing", 0);
    return cppan::encode_result(cost::readPricing(arg0));
  });

  registry.add("estimateCost", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("estimateCost", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "estimateCost", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "estimateCost", 1);
    return cppan::encode_result(cost::estimateCost(arg0, arg1));
  });

  registry.add("formatUsd", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatUsd", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatUsd", 0);
    return cppan::encode_result(cost::formatUsd(arg0));
  });

  registry.add("formatTokens", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatTokens", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatTokens", 0);
    return cppan::encode_result(cost::formatTokens(arg0));
  });

  registry.add("costReport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("costReport", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "costReport", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "costReport", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "costReport", 2);
    const auto arg3 = cppan::decode<std::string_view>(args.at(3), "costReport", 3);
    return cppan::encode_result(cost::costReport(arg0, arg1, arg2, arg3));
  });

  registry.add("costBreakdown", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("costBreakdown", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "costBreakdown", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "costBreakdown", 1);
    return cppan::encode_result(cost::costBreakdown(arg0, arg1));
  });

}
