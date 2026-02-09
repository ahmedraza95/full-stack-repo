const mongoose = require("mongoose");

const streakSchema = new mongoose.Schema(
    {
        deviceId: {
            type: String,
            required: true,
            unique: true,
            index: true
        },

        // optional: agar user login kare to link ho jaye
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        current: {
            type: Number,
            default: 0
        },

        best: {
            type: Number,
            default: 0
        },

        lastDate: {
            type: Date
        },

        totalDaysActive: {
            type: Number,
            default: 0
        },

        history: [
            {
                date: { type: Date },
                tasksCompleted: { type: Number, default: 0 },
                analysesCount: { type: Number, default: 0 }
            }
        ]
    },
    { timestamps: true }
);

module.exports = mongoose.model("Streak", streakSchema);
