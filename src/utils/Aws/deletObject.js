// const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
import { s3Client } from "./s3-credentials.js";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";

export const deleteObject = async (key) => {
  try {
    console.log("key", key);
    const params = {
      Bucket: process.env.AWS_S3_BUCKET,
      Key: key,
    };
    const command = new DeleteObjectCommand(params);
    const data = await s3Client.send(command);

    if (data.$metadata.httpStatusCode !== 204) {
      return { status: 400, data };
    }
    return { status: 204 };
  } catch (err) {
    console.error(err);
  }
};

export const deleteObjectByUrl = async (url) => {
  if (!url) return;
  try {
    const key = new URL(url).pathname.substring(1);
    await deleteObject(key);
  } catch (error) {
    console.error("Failed to parse or delete URL:", error);
  }
};