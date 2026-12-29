// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import model_failover;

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
  registry.add("isQuotaFailure", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isQuotaFailure", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "isQuotaFailure", 0);
    return cppan::encode_result(model_failover::isQuotaFailure(arg0));
  });

  registry.add("routeKey", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("routeKey", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "routeKey", 0);
    return cppan::encode_result(model_failover::routeKey(arg0));
  });

  registry.add("rankFailoverRoutes", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("rankFailoverRoutes", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rankFailoverRoutes", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "rankFailoverRoutes", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "rankFailoverRoutes", 2);
    return cppan::encode_result(model_failover::rankFailoverRoutes(arg0, arg1, arg2));
  });

  registry.add("selectFailoverRoute", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("selectFailoverRoute", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "selectFailoverRoute", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "selectFailoverRoute", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "selectFailoverRoute", 2);
    return cppan::encode_result(model_failover::selectFailoverRoute(arg0, arg1, arg2));
  });

}
