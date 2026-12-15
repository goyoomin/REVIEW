const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { resolveMongoDatabaseName } = require("@/lib/config/mongodb")

test("MongoDB connections without a database keep the existing REVIEW database", () => {
  assert.equal(resolveMongoDatabaseName("mongodb+srv://cluster.example.net/"), "REVIEW")
  assert.equal(resolveMongoDatabaseName("mongodb://localhost:27017?retryWrites=true"), "REVIEW")
  assert.equal(resolveMongoDatabaseName("mongodb://host1:27017,host2:27017/?replicaSet=rs0"), "REVIEW")
})

test("MongoDB connections respect an explicit database or environment override", () => {
  assert.equal(resolveMongoDatabaseName("mongodb+srv://cluster.example.net/staging?retryWrites=true"), "staging")
  assert.equal(resolveMongoDatabaseName("mongodb://localhost:27017/staging", " REVIEW "), "REVIEW")
  assert.equal(resolveMongoDatabaseName("mongodb://localhost:27017/staging", "  "), "staging")
  assert.equal(resolveMongoDatabaseName("mongodb://host1:27017,host2:27017/staging"), "staging")
})
