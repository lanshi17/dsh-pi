// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import session_views;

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
  registry.add("traceEntries", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("traceEntries", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "traceEntries", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "traceEntries", 1);
    return cppan::encode_result(session_views::traceEntries(arg0, arg1));
  });

  registry.add("clockLabel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("clockLabel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<double>(args.at(0), "clockLabel", 0);
    return cppan::encode_result(session_views::clockLabel(arg0));
  });

  registry.add("traceRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("traceRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "traceRows", 0);
    return cppan::encode_result(session_views::traceRows(arg0));
  });

  registry.add("timelineRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("timelineRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "timelineRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "timelineRows", 1);
    return cppan::encode_result(session_views::timelineRows(arg0, arg1));
  });

  registry.add("jobRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("jobRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "jobRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "jobRows", 1);
    return cppan::encode_result(session_views::jobRows(arg0, arg1));
  });

  registry.add("tokenSummary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("tokenSummary", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "tokenSummary", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "tokenSummary", 1);
    return cppan::encode_result(session_views::tokenSummary(arg0, arg1));
  });

  registry.add("tipLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("tipLines", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "tipLines", 0);
    return cppan::encode_result(session_views::tipLines(arg0));
  });

}
