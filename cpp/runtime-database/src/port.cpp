// Port of src.shared.runtime.database (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module database;
namespace database {
[[nodiscard]] cppan::Result<cppan::Json> assertDatabaseSchema(const cppan::Json& db, const cppan::Json& label) {
  (void)label;
  if (db.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'prepare')"});
  }
  // db.prepare cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "db.prepare is not a function"});
}
[[nodiscard]] cppan::Result<cppan::Json> ensureDatabaseSchema(const cppan::Json& db, const cppan::Json& label) {
  return assertDatabaseSchema(db, label);
}
}  // namespace database
