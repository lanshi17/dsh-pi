// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import stats;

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
  registry.add("computeStats", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("computeStats", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "computeStats", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "computeStats", 1);
    return cppan::encode_result(stats::computeStats(arg0, arg1));
  });

  registry.add("formatDuration", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatDuration", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "formatDuration", 0);
    return cppan::encode_result(stats::formatDuration(arg0));
  });

  registry.add("statsRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("statsRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "statsRows", 0);
    return cppan::encode_result(stats::statsRows(arg0));
  });

}
