const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
    name: String,
    email: String,
    deviceId: { type: String, unique: true },
    totalAnalyses: { type: Number, default: 0 },
    totalTasks: { type: Number, default: 0 },
    lastActive: Date
});

module.exports = mongoose.model("User", userSchema);
