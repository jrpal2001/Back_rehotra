import mongoose from "mongoose";

const dbUri = "mongodb+srv://jyotiranjanpalsipu_db_user:R2WzTFEVZU2Jm3WD@phase2rehotra.s6yxy0w.mongodb.net/Rehotra?appName=Phase2Rehotra";

const run = async () => {
  try {
    await mongoose.connect(dbUri);
    console.log("✅ Connected to MongoDB");

    const collection = mongoose.connection.db.collection("rehotraids");

    // List all current indexes
    const indexes = await collection.indexes();
    console.log("\n📋 Current indexes on rehotraids:");
    indexes.forEach((idx) => {
      console.log(`  - ${idx.name}: ${JSON.stringify(idx.key)} ${idx.unique ? "(UNIQUE)" : ""}`);
    });

    // Drop the old aaddharCard + role unique index
    const oldIndexName = "aaddharCard_1_role_1";
    const hasOldIndex = indexes.some((idx) => idx.name === oldIndexName);

    if (hasOldIndex) {
      await collection.dropIndex(oldIndexName);
      console.log(`\n✅ Dropped old index: ${oldIndexName}`);
    } else {
      console.log(`\n⚠️ Old index "${oldIndexName}" not found — already removed or named differently.`);
    }

    // List indexes after cleanup
    const updatedIndexes = await collection.indexes();
    console.log("\n📋 Indexes after cleanup:");
    updatedIndexes.forEach((idx) => {
      console.log(`  - ${idx.name}: ${JSON.stringify(idx.key)} ${idx.unique ? "(UNIQUE)" : ""}`);
    });

    await mongoose.disconnect();
    console.log("\n✅ Done. Disconnected.");
    process.exit(0);
  } catch (error) {
    console.error("❌ Error:", error.message);
    process.exit(1);
  }
};

run();
