// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import local_data;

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
  registry.add("privateDirectory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("privateDirectory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "privateDirectory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "privateDirectory", 1);
    return cppan::encode_result(local_data::privateDirectory(arg0, arg1));
  });

  registry.add("packaged", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("packaged", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "packaged", 0);
    return cppan::encode_result(local_data::packaged(arg0));
  });

  registry.add("localEnvironment", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("localEnvironment", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "localEnvironment", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "localEnvironment", 1);
    return cppan::encode_result(local_data::localEnvironment(arg0, arg1));
  });

}
