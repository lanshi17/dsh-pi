// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import session_family;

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
  registry.add("snippet", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("snippet", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "snippet", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "snippet", 1);
    return cppan::encode_result(session_family::snippet(arg0, arg1));
  });

  registry.add("turnChoices", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("turnChoices", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "turnChoices", 0);
    return cppan::encode_result(session_family::turnChoices(arg0));
  });

  registry.add("forkBoundary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("forkBoundary", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "forkBoundary", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "forkBoundary", 1);
    return cppan::encode_result(session_family::forkBoundary(arg0, arg1));
  });

  registry.add("rewindBoundary", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("rewindBoundary", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rewindBoundary", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "rewindBoundary", 1);
    return cppan::encode_result(session_family::rewindBoundary(arg0, arg1));
  });

  registry.add("familyEntries", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("familyEntries", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "familyEntries", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "familyEntries", 1);
    return cppan::encode_result(session_family::familyEntries(arg0, arg1));
  });

  registry.add("familyRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("familyRows", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "familyRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "familyRows", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "familyRows", 2);
    return cppan::encode_result(session_family::familyRows(arg0, arg1, arg2));
  });

}
