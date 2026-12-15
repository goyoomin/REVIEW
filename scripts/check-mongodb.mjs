import nextEnv from "@next/env";
import { MongoClient } from "mongodb";
import { resolveMongoDatabaseName } from "../lib/config/mongodb.ts";

nextEnv.loadEnvConfig(process.cwd());

const uri = process.env.MONGODB_URI?.trim();
if (!uri) {
  console.error("MONGODB_URI가 설정되지 않았습니다. .env.local을 확인해주세요.");
  process.exit(1);
}

// Bound DNS resolution too: serverSelectionTimeoutMS starts after SRV lookup.
const deadline = setTimeout(() => {
  console.error("MongoDB 연결 시간이 초과되었습니다. DNS 및 네트워크 연결을 확인해주세요.");
  process.exit(1);
}, 20_000);
const client = new MongoClient(uri, {
  serverSelectionTimeoutMS: 7_000,
  connectTimeoutMS: 5_000,
});

try {
  await client.connect();
  const dbName = resolveMongoDatabaseName(uri, process.env.MONGODB_DB_NAME);
  await client.db(dbName).command({ ping: 1 });
  console.log("MongoDB 연결 성공 (ping OK)");
} catch (error) {
  process.exitCode = 1;
  // Never print the URI, credentials, or the driver's raw error message.
  console.error("MongoDB 연결 실패:", error.name);
  if (error.code === 18) {
    console.error("Atlas Database Access의 사용자와 MONGODB_URI 비밀번호를 확인해주세요.");
  } else {
    for (const server of error.reason?.servers?.values() ?? []) {
      console.error("서버 상태:", server.type, "오류:", server.error?.name ?? "Unknown");
    }
    console.error("Atlas Network Access에서 앱 서버의 공인 IP가 허용되어 있는지 확인해주세요.");
    console.error("IP가 이미 허용되어 있다면, 해당 Atlas 프로젝트의 Connect → Drivers 호스트가 MONGODB_URI와 일치하는지 확인해주세요.");
    console.error("클러스터 실행 상태, DNS 및 방화벽의 TCP 27017 접근도 확인해주세요.");
    console.error("안내: https://www.mongodb.com/docs/atlas/troubleshoot-connection/");
  }
} finally {
  await client.close();
  clearTimeout(deadline);
}
