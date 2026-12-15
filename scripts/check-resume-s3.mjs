import { createHash, randomUUID } from "node:crypto";
import nextEnv from "@next/env";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

nextEnv.loadEnvConfig(process.cwd());

const region = process.env.AWS_REGION?.trim();
const bucket = process.env.AWS_S3_BUCKET_NAME?.trim();
const origin = process.env.RESUME_FRONTEND_ORIGIN?.trim();
const missing = ["AWS_REGION", "AWS_S3_BUCKET_NAME"].filter((name) => !process.env[name]?.trim());

if (missing.length) {
  console.error(`이력서 S3 설정 누락: ${missing.join(", ")}`);
  process.exitCode = 2;
} else {
  const client = new S3Client({ region, maxAttempts: 1 });
  const key = `resumes/__setup-check__/${randomUUID()}.txt`;
  const body = Buffer.from("REVIEW resume S3 setup check", "utf8");
  const checksum = createHash("sha256").update(body).digest("base64");
  let uploaded = false;

  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "text/plain",
      ChecksumSHA256: checksum,
      ServerSideEncryption: "AES256",
    }));
    uploaded = true;

    const head = await client.send(new HeadObjectCommand({
      Bucket: bucket, Key: key, ChecksumMode: "ENABLED",
    }));
    if (head.ChecksumSHA256 !== checksum || head.ContentLength !== body.length) {
      throw new Error("저장된 파일의 길이 또는 SHA-256 체크섬이 일치하지 않습니다.");
    }

    const object = await client.send(new GetObjectCommand({
      Bucket: bucket, Key: key, Range: "bytes=0-7",
    }));
    const prefix = Buffer.from(await object.Body.transformToByteArray());
    if (!prefix.equals(body.subarray(0, 8))) {
      throw new Error("저장된 파일의 부분 다운로드 결과가 일치하지 않습니다.");
    }

    if (origin) {
      const url = new URL(`https://s3.${region}.amazonaws.com/${bucket}/${key}`);
      const preflight = await fetch(url, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "PUT",
          "Access-Control-Request-Headers": "content-type,x-amz-checksum-sha256,x-amz-server-side-encryption",
        },
      });
      if (preflight.headers.get("access-control-allow-origin") !== origin) {
        throw new Error(`브라우저 업로드 CORS가 ${origin}을(를) 허용하지 않습니다 (HTTP ${preflight.status}).`);
      }
    }

    console.log(`이력서 S3 읽기·쓰기·체크섬 확인 성공: ${bucket} (${region})`);
    if (origin) console.log(`브라우저 업로드 CORS 확인 성공: ${origin}`);
  } catch (error) {
    console.error(`이력서 S3 확인 실패: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    if (uploaded) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        console.log("검사용 임시 객체 삭제 완료");
      } catch (error) {
        console.error(`검사용 임시 객체 삭제 실패: ${key} (${error instanceof Error ? error.name : "S3Error"})`);
        process.exitCode = 1;
      }
    }
    client.destroy();
  }
}
