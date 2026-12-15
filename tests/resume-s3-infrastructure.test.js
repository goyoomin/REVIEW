const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const template = JSON.parse(fs.readFileSync(path.join(__dirname, "../infrastructure/resume-s3.json"), "utf8"))

test("resume bucket is private, encrypted, retained, and limited to the deployed origin", () => {
  const bucket = template.Resources.ResumeBucket
  assert.equal(bucket.Type, "AWS::S3::Bucket")
  assert.equal(bucket.DeletionPolicy, "Retain")
  assert.equal(bucket.UpdateReplacePolicy, "Retain")
  assert.deepEqual(Object.values(bucket.Properties.PublicAccessBlockConfiguration), [true, true, true, true])
  assert.equal(bucket.Properties.OwnershipControls.Rules[0].ObjectOwnership, "BucketOwnerEnforced")
  assert.equal(bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm, "AES256")
  const cors = bucket.Properties.CorsConfiguration.CorsRules[0]
  assert.deepEqual(cors.AllowedMethods, ["PUT"])
  assert.deepEqual(cors.AllowedOrigins, [
    { Ref: "FrontendOrigin" },
    { "Fn::If": ["HasDevelopmentOrigin", { Ref: "DevelopmentOrigin" }, { Ref: "AWS::NoValue" }] },
  ])
  assert.deepEqual(cors.AllowedHeaders, ["Content-Type", "x-amz-checksum-sha256", "x-amz-server-side-encryption"])
  assert.doesNotMatch(template.Parameters.FrontendOrigin.AllowedPattern, /\[\*\]/)
})

test("application policy is unattached and grants only object access under resumes/", () => {
  const policy = template.Resources.ResumeObjectPolicy
  assert.equal(policy.Type, "AWS::IAM::ManagedPolicy")
  assert.equal(policy.Properties.Roles, undefined)
  assert.equal(policy.Properties.Users, undefined)
  assert.equal(policy.Properties.Groups, undefined)
  assert.deepEqual(policy.Properties.PolicyDocument.Statement, [{
    Effect: "Allow",
    Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
    Resource: [{ "Fn::Sub": "${ResumeBucket.Arn}/resumes/*" }],
  }])
  assert.deepEqual(Object.keys(template.Outputs).sort(), ["ApplicationPolicyArn", "BucketName", "BucketRegion"])
})
