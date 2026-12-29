// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import database;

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
  registry.add("assertDatabaseSchema", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("assertDatabaseSchema", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "assertDatabaseSchema", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "assertDatabaseSchema", 1);
    return cppan::encode_result(database::assertDatabaseSchema(arg0, arg1));
  });

  registry.add("ensureDatabaseSchema", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("ensureDatabaseSchema", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "ensureDatabaseSchema", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "ensureDatabaseSchema", 1);
    return cppan::encode_result(database::ensureDatabaseSchema(arg0, arg1));
  });

}
