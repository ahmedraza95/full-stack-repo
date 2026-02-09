const mongoose = require("mongoose");

const taskSchema = new mongoose.Schema({
    day: { type: Number, required: true },   // 🔥 Day number in journey
    id: { type: String, required: true }, // 👈 yahi use hoga
    title: String,
    description: String,
    completed: { type: Boolean, default: false },
    priority: { type: String, default: "medium" },
    notes: String,
});

const taskPlanSchema = new mongoose.Schema({
    deviceId: { type: String, required: true, unique: true },

    totalDays: { type: Number, default: 30 },   // 🔥 Full transformation length
    tasks: [taskSchema],                        // 🔥 DAY-BY-DAY tasks

    strategy: {
        overview: String,
        phases: [String],                       // Journey stages
        estimatedTime: String
    },

    currentStreak: { type: Number, default: 0 },
    longestStreak: { type: Number, default: 0 },
    planStartDate: { type: Date, default: Date.now }
});

module.exports = mongoose.model("TaskPlan", taskPlanSchema);
