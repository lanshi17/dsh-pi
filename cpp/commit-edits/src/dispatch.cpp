// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import commit_edits;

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
  registry.add("toolChanges", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("toolChanges", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "toolChanges", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "toolChanges", 1);
    return cppan::encode_result(commit_edits::toolChanges(arg0, arg1));
  });

  registry.add("isolate", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("isolate", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isolate", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "isolate", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "isolate", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "isolate", 3);
    return cppan::encode_result(commit_edits::isolate(arg0, arg1, arg2, arg3));
  });

}
