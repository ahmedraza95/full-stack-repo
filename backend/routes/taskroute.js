
const { GoogleGenerativeAI } = require("@google/generative-ai");
const TaskPlan = require("../schema/taskschema"); // Mongoose schema
const express = require("express");
const router = express.Router();
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const getUserByDevice = require("../middleaware/getuserinfo");

router.post("/generate-strategy", getUserByDevice, async (req, res) => {
    const { problemText, userAnswers, results } = req.body;
    const deviceId = req.deviceId;

    if (!deviceId || !problemText || problemText.trim().length < 10) {
        return res.status(400).json({ error: "Invalid input data" });
    }

    try {
        console.log("🧠 Generating adaptive AI strategy...");

        const model = genAI.getGenerativeModel({
            model: "gemini-3-flash-preview"
        });

        const prompt = `
You are an expert transformation strategist and behavioral psychologist.

Your task:
- Deeply analyze the user's core problem
- Analyze AI follow-up Q&A answers
- Judge SEVERITY, HABIT DEPTH, and TIME REQUIRED
- Decide TOTAL DAYS dynamically (minimum 21, maximum 120)
- Create ONE realistic task per day
- Early days must be VERY EASY
- Gradually increase difficulty
- Tasks must be practical, emotional, and habit-based

VERY IMPORTANT:
• Total days MUST match task count
• Days should feel realistic (not rushed, not lazy)
• Base your decision on problem complexity and answers

Return ONLY valid JSON in this exact structure:

{
  "totalDays": 45,
  "tasks": [
    {
      "day": 1,
      "title": "Small first step",
      "description": "Simple and achievable task",
      "priority": "low",
      "notes": ""
    }
  ],
  "strategy": {
    "overview": "Explain the full transformation journey",
    "estimatedTime": "6–7 weeks",
    "phases": [
      "Awareness",
      "Stabilization",
      "Habit Building",
      "Momentum",
      "Long-term Integration"
    ]
  }
}

User main problem:
"${problemText}"

AI follow-up questions & user answers:
${JSON.stringify(userAnswers, null, 2)}

Previous AI analysis (if any):
${JSON.stringify(results || {}, null, 2)}
`;

        const aiResponse = await model.generateContent(prompt);
        let text = aiResponse.response.text();
        text = text.replace(/```(json)?/g, "").trim();

        let planData;
        try {
            planData = JSON.parse(text);
        } catch (err) {
            console.error("❌ AI JSON Parse Error:", text);
            return res.status(500).json({ error: "Invalid AI response format" });
        }

        // 🛡 HARD SAFETY VALIDATION
        let totalDays = Number(planData.totalDays);

        if (!totalDays || totalDays < 21 || totalDays > 120) {
            totalDays = 30;
        }

        if (!Array.isArray(planData.tasks)) {
            planData.tasks = [];
        }

        // 🔁 Ensure exact number of tasks
        if (planData.tasks.length !== totalDays) {
            planData.tasks = Array.from({ length: totalDays }, (_, i) => {
                const existing = planData.tasks[i] || {};
                return {
                    day: i + 1,
                    title: existing.title || "Focus on progress today",
                    description:
                        existing.description ||
                        "Take one meaningful step toward improvement",
                    priority: existing.priority || "medium",
                    notes: existing.notes || "",
                    completed: false
                };
            });
        }

        // 🔧 Normalize tasks
        planData.tasks = planData.tasks.map((task, index) => ({
            day: index + 1,
            title: task.title || "",
            description: task.description || "",
            completed: false,
            priority: task.priority || "medium",
            notes: task.notes || ""
        }));

        const savedPlan = await TaskPlan.findOneAndUpdate(
            { deviceId },
            {
                $set: {
                    deviceId,
                    totalDays,
                    tasks: planData.tasks,
                    strategy: planData.strategy || {},
                    planStartDate: new Date()
                }
            },
            { upsert: true, new: true }
        );

        res.json({
            success: true,
            data: savedPlan
        });

    } catch (err) {
        console.error("🔥 Generate strategy error:", err);
        res.status(500).json({ error: "Failed to generate strategy" });
    }
});

// Ask clarification questions before strategy
router.post("/ask-questions", async (req, res) => {
    try {
        const { problem } = req.body;
        console.log("Received problem for questions:", problem);
        if (!problem || problem.trim().length < 10) {
            return res.status(400).json({
                error: "Problem must be at least 10 characters"
            });
        }

        const model = genAI.getGenerativeModel({
            model: "gemini-3-flash-preview"
        });

        const prompt = `
You are an intelligent problem-solving assistant.

The user described this problem:
"${problem}"

Before creating any strategy or action plan, ask EXACTLY 5 clear, concise, and relevant questions.
Rules:
- Questions must be tailored to the problem
- No strategy, no advice, no explanation
- Output only a numbered list of 5 questions
`;

        const result = await model.generateContent(prompt);
        const text = result.response.text();

        // Clean & convert to array
        const questions = text
            .split("\n")
            .map(q => q.replace(/^\d+[\).\s]*/, "").trim())
            .filter(Boolean)
            .slice(0, 5);

        res.json({
            success: true,
            questions
        });

    } catch (error) {
        console.error("Ask Questions Error:", error);
        res.status(500).json({
            error: "Failed to generate questions"
        });
    }
});


module.exports = router;

