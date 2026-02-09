const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
app.use(cors({
    origin: 'https://problemtransformation.vercel.app', // frontend ka URL
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
}));
app.use(express.json());

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI)
    .then(() => console.log("✅ MongoDB Connected"))
    .catch(err => console.error("❌ MongoDB Connection Error:", err));
// MongoDB Schemas
const userSchema = new mongoose.Schema({
    deviceId: { type: String, required: true, unique: true },
    createdAt: { type: Date, default: Date.now },
    lastActive: { type: Date, default: Date.now },
    ipAddress: String,
    userAgent: String,
    totalAnalyses: { type: Number, default: 0 },
    totalTasks: { type: Number, default: 0 },
    preferences: {
        theme: { type: String, default: 'light' },
        notifications: { type: Boolean, default: true }
    }
});

const taskSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true },
    description: String,
    day: { type: Number, required: true },
    duration: String,
    priority: {
        type: String,
        enum: ['Low', 'Medium', 'High'],
        default: 'Medium'
    },
    completed: { type: Boolean, default: false },
    completedAt: Date,
    createdAt: { type: Date, default: Date.now },
    category: String,
    tags: [String]
});

const analysisSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    problem: { type: String, required: true },
    date: { type: Date, default: Date.now },
    clarity: { type: Number, min: 0, max: 100 },
    tags: [String],
    fullAnalysis: {
        perceivedProblem: String,
        realProblem: String,
        whyItHappens: String,
        actionSteps: [{
            day: Number,
            title: String,
            description: String,
            duration: String,
            priority: String
        }],
        commonMistakes: [String],
        insights: {
            confidence: Number,
            complexity: String,
            emotionalImpact: String,
            resolutionTime: String,
            commonPatterns: [String]
        },
        stats: {
            clarityScore: Number,
            actionability: Number,
            urgency: Number,
            confidenceBoost: Number
        }
    },
    geminiResponse: String,
    deviceInfo: {
        ip: String,
        userAgent: String,
        timestamp: Date
    }
});

const strategySchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    description: String,
    effectiveness: { type: Number, min: 0, max: 100 },
    isActive: { type: Boolean, default: false },
    usageCount: { type: Number, default: 0 },
    lastUsed: Date,
    steps: [String],
    category: String,
    successRate: Number,
    createdAt: { type: Date, default: Date.now }
});

// Create models
const User = require("./schema/userschema");
const Streak = require("./schema/streak")
const Task = mongoose.model('Task', taskSchema);
const TaskPlan = require("./schema/taskschema"); // Mongoose schema
const Analysis = mongoose.model('Analysis', analysisSchema);
const Strategy = mongoose.model('Strategy', strategySchema);
const getUserByDevice = require("./middleaware/getuserinfo");
// Gemini AI Setup
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
// Example — check exact availability first!
const model = genAI.getGenerativeModel({ model: "gemini-3-flash-preview" });






// Middleware to update streak on analysis
const updateStreak = async (userId) => {
    try {
        const streak = await Streak.findOne({ userId });
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        if (!streak.lastDate) {
            // First time
            streak.current = 1;
            streak.lastDate = today;
            streak.totalDaysActive = 1;
        } else {
            const lastDate = new Date(streak.lastDate);
            lastDate.setHours(0, 0, 0, 0);

            const diffTime = today - lastDate;
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays === 1) {
                // Consecutive day
                streak.current += 1;
                streak.totalDaysActive += 1;
            } else if (diffDays > 1) {
                // Streak broken
                streak.current = 1;
                streak.totalDaysActive += 1;
            }
            // If diffDays === 0, same day, no change

            streak.lastDate = today;
        }

        // Update best streak
        if (streak.current > streak.best) {
            streak.best = streak.current;
        }

        // Add to history
        streak.history.push({
            date: today,
            analysesCount: 1,
            tasksCompleted: 0
        });

        // Keep only last 30 days of history
        if (streak.history.length > 30) {
            streak.history = streak.history.slice(-30);
        }

        await streak.save();
        return streak;
    } catch (error) {
        console.error('Streak update error:', error);
    }
};

// API Routes

// Get or initialize user
app.get('/api/init', getUserByDevice, async (req, res) => {
    try {
        const user = req.user;
        const streak = req.streak;

        // Get user stats
        const totalAnalyses = await Analysis.countDocuments({ userId: user._id });
        const totalTasks = await Task.countDocuments({ userId: user._id });
        const completedTasks = await Task.countDocuments({
            userId: user._id,
            completed: true
        });

        // Update user stats
        user.totalAnalyses = totalAnalyses;
        user.totalTasks = totalTasks;
        await user.save();

        res.json({
            success: true,
            user: {
                deviceId: user.deviceId,
                createdAt: user.createdAt,
                totalAnalyses: user.totalAnalyses,
                totalTasks: user.totalTasks
            },
            streak: {
                current: streak.current,
                best: streak.best,
                lastDate: streak.lastDate,
                totalDaysActive: streak.totalDaysActive
            },
            stats: {
                completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0
            }
        });
    } catch (error) {
        console.error('Init error:', error);
        res.status(500).json({ error: 'Failed to initialize user' });
    }
});

// Analyze problem with Gemini AI
app.post('/api/analyze', getUserByDevice, async (req, res) => {
    try {
        const { problem } = req.body;
        const user = req.user;

        if (!problem || problem.trim().length < 10) {
            return res.status(400).json({ error: 'Problem must be at least 10 characters' });
        }

        console.log('Received problem:', problem);

        // Update streak
        const streak = await updateStreak(user._id);

        // Prepare Gemini prompt
        const prompt = `
Analyze this problem and provide structured insights in JSON format:

Problem: "${problem}"

Return JSON with these exact fields:
1. "perceivedProblem" (1-2 sentences)
2. "realProblem" (2-3 sentences)
3. "whyItHappens" (3-4 sentences)
4. "actionSteps" (array of 7 steps: day, title, description, duration, priority)
5. "commonMistakes" (array of 5 mistakes)
6. "insights" (object: confidence, complexity, emotionalImpact, resolutionTime, commonPatterns)
7. "stats" (object: clarityScore, actionability, urgency, confidenceBoost)
`;

        // Gemini API call
        const result = await model.generateContent(prompt);
        const response = await result.response;
        const text = response.text();

        console.log('Gemini response received');

        // Parse response
        let analysisData;
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            analysisData = jsonMatch ? JSON.parse(jsonMatch[0]) : {
                perceivedProblem: text.substring(0, 200) + "...",
                realProblem: "The core issue requires deeper analysis.",
                whyItHappens: "Patterns emerge from repeated behaviors.",
                actionSteps: [],
                commonMistakes: [],
                insights: { confidence: 85, complexity: "Medium", resolutionTime: "1-2 weeks" },
                stats: { clarityScore: 75, actionability: 80, urgency: 65, confidenceBoost: 45 }
            };
        } catch {
            analysisData = {
                perceivedProblem: "Analysis in progress...",
                realProblem: "Detailed analysis soon.",
                whyItHappens: "Identifying patterns.",
                actionSteps: [],
                commonMistakes: [],
                insights: { confidence: 85, complexity: "Medium", resolutionTime: "1-2 weeks" },
                stats: { clarityScore: 75, actionability: 80, urgency: 65, confidenceBoost: 45 }
            };
        }

        // Map string → number for insights & stats
        const mapValues = { "Low": 30, "Medium": 60, "High": 85 };

        if (analysisData.insights && typeof analysisData.insights.confidence === "string") {
            analysisData.insights.confidence = mapValues[analysisData.insights.confidence] || 0;
        }

        if (analysisData.stats) {
            for (let key of ["clarityScore", "actionability", "urgency", "confidenceBoost"]) {
                if (typeof analysisData.stats[key] === "string") {
                    analysisData.stats[key] = mapValues[analysisData.stats[key]] || 0;
                }
            }
        }

        // Calculate clarity score
        const clarityScore = Math.min(95, Math.max(60, Math.round((problem.length / 500) * 40 + 60)));

        // Async DB save
        (async () => {
            try {
                const analysis = new Analysis({
                    userId: user._id,
                    problem: problem.trim(),
                    clarity: clarityScore,
                    tags: extractTags(problem),
                    fullAnalysis: analysisData,
                    geminiResponse: text,
                    deviceInfo: {
                        ip: req.ip,
                        userAgent: req.headers['user-agent'],
                        timestamp: new Date()
                    }
                });
                await analysis.save();

                // Update user stats
                user.totalAnalyses += 1;
                await user.save();

                // Create tasks
                if (analysisData.actionSteps?.length) {
                    const tasksToCreate = analysisData.actionSteps.map(step => ({
                        userId: user._id,
                        title: step.title,
                        description: step.description,
                        day: step.day,
                        duration: step.duration,
                        priority: step.priority || 'Medium',
                        completed: false,
                        category: 'analysis-generated',
                        tags: ['auto-generated']
                    }));
                    await Task.insertMany(tasksToCreate);
                }
            } catch (dbErr) {
                console.error('Async DB error:', dbErr);
            }
        })();

        // Immediate response
        res.json({
            success: true,
            analysis: analysisData,
            streak: {
                current: streak.current,
                best: streak.best,
                totalDaysActive: streak.totalDaysActive
            },
            stats: { clarityScore }
        });

    } catch (error) {
        console.error('Analysis error:', error);
        res.status(500).json({
            error: 'Analysis failed',
            details: error.message,
            fallback: true
        });
    }
});



// Helper function to extract tags from problem text
function extractTags(problem) {
    const commonTags = ['work', 'career', 'relationship', 'family', 'health', 'finance', 'productivity', 'stress', 'anxiety', 'decision', 'time', 'communication', 'team', 'personal', 'professional'];
    const tags = [];
    const problemLower = problem.toLowerCase();

    commonTags.forEach(tag => {
        if (problemLower.includes(tag)) {
            tags.push(tag);
        }
    });

    return tags.length > 0 ? tags : ['general'];
}

// Get dashboard data
app.get('/api/dashboard', getUserByDevice, async (req, res) => {
    try {
        const user = req.user;
        const streak = req.streak;

        // Get analyses in last 30 days
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        const [analyses, tasks, recentAnalyses] = await Promise.all([
            Analysis.find({
                userId: user._id,
                date: { $gte: thirtyDaysAgo }
            }),
            Task.find({ userId: user._id }),
            Analysis.find({ userId: user._id })
                .sort({ date: -1 })
                .limit(5)
                .select('problem date clarity tags')
        ]);

        // Calculate stats
        const totalAnalyses = analyses.length;
        const avgClarity = analyses.length > 0
            ? Math.round(analyses.reduce((sum, a) => sum + (a.clarity || 0), 0) / analyses.length)
            : 0;

        const completedTasks = tasks.filter(t => t.completed).length;
        const completionRate = tasks.length > 0
            ? Math.round((completedTasks / tasks.length) * 100)
            : 0;

        // Get categories from tags
        const allTags = analyses.flatMap(a => a.tags || []);
        const tagCounts = {};
        allTags.forEach(tag => {
            tagCounts[tag] = (tagCounts[tag] || 0) + 1;
        });

        const topCategories = Object.entries(tagCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([tag]) => tag);

        // Weekly progress (last 7 days)
        const weekAnalyses = analyses.filter(a => {
            const weekAgo = new Date();
            weekAgo.setDate(weekAgo.getDate() - 7);
            return a.date >= weekAgo;
        }).length;

        const weeklyProgress = totalAnalyses > 0
            ? Math.round((weekAnalyses / totalAnalyses) * 100)
            : 0;

        res.json({
            success: true,
            stats: {
                totalAnalyses,
                avgClarity,
                completionRate,
                currentStreak: streak.current,
                bestStreak: streak.best,
                totalTasks: tasks.length,
                completedTasks
            },
            recentAnalyses: recentAnalyses.map(a => ({
                id: a._id,
                problem: a.problem.substring(0, 100) + (a.problem.length > 100 ? '...' : ''),
                date: a.date,
                clarity: a.clarity,
                tags: a.tags
            })),
            progress: {
                weekly: weeklyProgress,
                monthly: Math.round((totalAnalyses / 30) * 100),
                quarterly: Math.round((totalAnalyses / 90) * 100)
            },
            insights: {
                topCategories,
                avgResolutionTime: "2.3 weeks",
                successRate: Math.round(avgClarity * 0.9), // Based on clarity score
                mostActiveDay: getMostActiveDay(analyses),
                problemTypes: Object.keys(tagCounts).slice(0, 5)
            }
        });

    } catch (error) {
        console.error('Dashboard error:', error);
        res.status(500).json({ error: 'Failed to load dashboard' });
    }
});

// Helper function to get most active day
function getMostActiveDay(analyses) {
    if (analyses.length === 0) return 'Monday';

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];

    analyses.forEach(analysis => {
        const day = new Date(analysis.date).getDay();
        dayCounts[day]++;
    });

    const maxIndex = dayCounts.indexOf(Math.max(...dayCounts));
    return days[maxIndex];
}

// TASKS ENDPOINTS
app.get("/api/tasks", getUserByDevice, async (req, res) => {
    try {
        const { status, priority } = req.query;
        const deviceId = req.deviceId;


        const plan = await TaskPlan.findOne({ deviceId });


        if (!plan || !Array.isArray(plan.tasks)) {
            return res.json({
                success: true,
                tasks: [],
                stats: {
                    total: 0,
                    completed: 0,
                    pending: 0
                }
            });
        }

        let tasks = [...plan.tasks];

        // ✅ Status filter
        if (status === "completed") {
            tasks = tasks.filter(t => t.completed === true);
        } else if (status === "pending") {
            tasks = tasks.filter(t => t.completed === false);
        }

        // ✅ Priority filter
        if (priority) {
            tasks = tasks.filter(
                t => t.priority?.toLowerCase() === priority.toLowerCase()
            );
        }

        // ✅ Sort by day
        tasks.sort((a, b) => a.day - b.day);

        // 📊 Stats (from ALL tasks, not filtered)
        const allTasks = plan.tasks;

        const stats = {
            total: allTasks.length,
            completed: allTasks.filter(t => t.completed).length,
            pending: allTasks.filter(t => !t.completed).length,
            highPriority: allTasks.filter(t => t.priority === "high").length,
            mediumPriority: allTasks.filter(t => t.priority === "medium").length,
            lowPriority: allTasks.filter(t => t.priority === "low").length,
            currentStreak: plan.currentStreak || 0,
            longestStreak: plan.longestStreak || 0,
            totalDays: plan.totalDays,
            planStartDate: plan.planStartDate
        };

        res.json({
            success: true,
            strategy: plan.strategy,
            tasks: tasks.map((t, index) => ({
                _id: t._id,
                id: `${plan._id}-${index}`, // virtual id for frontend
                day: t.day,
                title: t.title,
                description: t.description,
                priority: t.priority,
                completed: t.completed,
                notes: t.notes || ""
            })),
            stats
        });

    } catch (error) {
        console.error("🔥 Get tasks error:", error);
        res.status(500).json({ error: "Failed to load tasks" });
    }
});

app.put("/api/tasks/:taskId/complete", getUserByDevice, async (req, res) => {
    try {
        console.log('chala')
        const { taskId } = req.params;
        const deviceId = req.deviceId;

        // 1️⃣ Update the task
        const task = await TaskPlan.findOneAndUpdate(
            {
                deviceId,
                "tasks._id": taskId

            },
            {
                $set: {
                    "tasks.$.completed": true,
                    "tasks.$.completedAt": new Date()
                }
            },
            { new: true }
        );


        console.log("rukgaya1", task)
        // 2️⃣ Update streak
        if (!task) {
            return res.status(404).json({ success: false, error: "Task not found" });
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0); // normalize day

        let streak = await Streak.findOne({ deviceId });

        if (!streak) {
            // 🆕 First time streak create
            streak = await Streak.create({
                deviceId,
                current: 1,
                best: 1,
                lastDate: today
            });
        } else {
            const last = streak.lastDate
                ? new Date(streak.lastDate)
                : null;

            if (last) last.setHours(0, 0, 0, 0);

            // 🛑 Same day → no change
            if (last && last.getTime() === today.getTime()) {
                // already counted today
            }
            // 🔥 Consecutive day
            else if (
                last &&
                today.getTime() - last.getTime() === 24 * 60 * 60 * 1000
            ) {
                streak.current += 1;
                streak.best = Math.max(streak.best, streak.current);
                streak.lastDate = today;
                await streak.save();
            }
            // ❌ Break in streak
            else {
                streak.current = 1;
                streak.best = Math.max(streak.best, 1);
                streak.lastDate = today;
                await streak.save();
            }
        }

        console.log("rukgaya2")
        // 3️⃣ Return updated task and streak
        res.json({
            success: true,
            task,
            streak: await Streak.findOne({ deviceId })
        });
    } catch (err) {
        console.error("Error completing task:", err);
        res.status(500).json({ success: false, error: "Failed to mark task as complete" });
    }
});
// app.post('/api/tasks', getUserByDevice, async (req, res) => {
//     try {
//         const user = req.user;
//         const { title, description, day, duration, priority, category, tags } = req.body;

//         if (!title) {
//             return res.status(400).json({ error: 'Title is required' });
//         }

//         const task = new Task({
//             userId: user._id,
//             title,
//             description: description || '',
//             day: day || 1,
//             duration: duration || '30 mins',
//             priority: priority || 'Medium',
//             category: category || 'manual',
//             tags: tags || [],
//             completed: false
//         });

//         await task.save();

//         // Update user stats
//         user.totalTasks += 1;
//         await user.save();

//         res.status(201).json({
//             success: true,
//             task: {
//                 id: task._id,
//                 ...task.toObject()
//             },
//             message: 'Task created successfully'
//         });

//     } catch (error) {
//         console.error('Create task error:', error);
//         res.status(500).json({ error: 'Failed to create task' });
//     }
// });

app.put('/api/tasks/:id', getUserByDevice, async (req, res) => {
    try {
        const { id } = req.params;
        const updates = req.body;

        const task = await Task.findOne({
            _id: id,
            userId: req.user._id
        });

        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }

        // If marking as completed, set completedAt
        if (updates.completed === true && !task.completed) {
            updates.completedAt = new Date();
        } else if (updates.completed === false) {
            updates.completedAt = null;
        }

        Object.assign(task, updates);
        await task.save();

        res.json({
            success: true,
            task,
            message: 'Task updated successfully'
        });

    } catch (error) {
        console.error('Update task error:', error);
        res.status(500).json({ error: 'Failed to update task' });
    }
});

app.delete('/api/tasks/:id', getUserByDevice, async (req, res) => {
    try {
        const { id } = req.params;

        const task = await Task.findOneAndDelete({
            _id: id,
            userId: req.user._id
        });

        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }

        // Update user stats
        req.user.totalTasks = Math.max(0, req.user.totalTasks - 1);
        await req.user.save();

        res.json({
            success: true,
            message: 'Task deleted successfully'
        });

    } catch (error) {
        console.error('Delete task error:', error);
        res.status(500).json({ error: 'Failed to delete task' });
    }
});

// STRATEGY ENDPOINTS
app.get('/api/strategy', getUserByDevice, async (req, res) => {
    try {
        const user = req.user;

        // Get or create default strategies for user
        let strategies = await Strategy.find({ userId: user._id });

        if (strategies.length === 0) {
            // Create default strategies
            const defaultStrategies = [
                {
                    userId: user._id,
                    name: 'Progressive Analysis',
                    description: 'Break down complex problems into manageable parts',
                    effectiveness: 92,
                    isActive: true,
                    usageCount: 0,
                    steps: ['Define scope', 'Identify patterns', 'Generate solutions', 'Test assumptions'],
                    category: 'problem-solving',
                    successRate: 85
                },
                {
                    userId: user._id,
                    name: 'Root Cause Analysis',
                    description: 'Identify underlying causes rather than symptoms',
                    effectiveness: 87,
                    isActive: true,
                    usageCount: 0,
                    steps: ['Ask "why" 5 times', 'Identify patterns', 'Trace effects to causes'],
                    category: 'diagnostic',
                    successRate: 88
                },
                {
                    userId: user._id,
                    name: 'Decision Matrix',
                    description: 'Evaluate options based on weighted criteria',
                    effectiveness: 78,
                    isActive: false,
                    usageCount: 0,
                    steps: ['List criteria', 'Assign weights', 'Score options', 'Calculate totals'],
                    category: 'decision-making',
                    successRate: 82
                },
                {
                    userId: user._id,
                    name: 'SWOT Analysis',
                    description: 'Assess strengths, weaknesses, opportunities, threats',
                    effectiveness: 85,
                    isActive: true,
                    usageCount: 0,
                    steps: ['List internal factors', 'List external factors', 'Prioritize', 'Create action plan'],
                    category: 'strategic',
                    successRate: 80
                }
            ];

            strategies = await Strategy.insertMany(defaultStrategies);
        }

        // Get strategy performance from analyses
        const analyses = await Analysis.find({ userId: user._id });
        const totalStrategiesUsed = strategies.reduce((sum, s) => sum + s.usageCount, 0);
        const averageEffectiveness = strategies.length > 0
            ? Math.round(strategies.reduce((sum, s) => sum + s.effectiveness, 0) / strategies.length)
            : 0;

        const recommendations = [
            "Use Progressive Analysis for complex multi-faceted problems",
            "Apply Root Cause Analysis when symptoms keep recurring",
            "Try Decision Matrix when choosing between multiple options",
            "SWOT Analysis works best for strategic planning"
        ];

        res.json({
            success: true,
            strategies: strategies.map(s => ({
                id: s._id,
                name: s.name,
                description: s.description,
                effectiveness: s.effectiveness,
                isActive: s.isActive,
                usageCount: s.usageCount,
                lastUsed: s.lastUsed,
                steps: s.steps,
                category: s.category,
                successRate: s.successRate
            })),
            recommendations,
            performanceMetrics: {
                averageEffectiveness,
                totalStrategiesUsed,
                mostEffective: strategies.reduce((a, b) => a.effectiveness > b.effectiveness ? a : b).name,
                successRate: Math.round(averageEffectiveness * 0.9),
                totalAnalyses: analyses.length
            },
            activeStrategies: strategies.filter(s => s.isActive),
            lastUpdated: new Date().toISOString()
        });

    } catch (error) {
        console.error('Strategy error:', error);
        res.status(500).json({ error: 'Failed to load strategies' });
    }
});

app.post('/api/strategy/activate', getUserByDevice, async (req, res) => {
    try {
        const { strategyId } = req.body;

        const strategy = await Strategy.findOne({
            _id: strategyId,
            userId: req.user._id
        });

        if (!strategy) {
            return res.status(404).json({ error: 'Strategy not found' });
        }

        strategy.isActive = true;
        strategy.lastUsed = new Date();
        strategy.usageCount += 1;
        await strategy.save();

        res.json({
            success: true,
            strategy,
            message: 'Strategy activated successfully'
        });

    } catch (error) {
        console.error('Activate strategy error:', error);
        res.status(500).json({ error: 'Failed to activate strategy' });
    }
});

app.post('/api/strategy/deactivate', getUserByDevice, async (req, res) => {
    try {
        const { strategyId } = req.body;

        const strategy = await Strategy.findOne({
            _id: strategyId,
            userId: req.user._id
        });

        if (!strategy) {
            return res.status(404).json({ error: 'Strategy not found' });
        }

        strategy.isActive = false;
        await strategy.save();

        res.json({
            success: true,
            strategy,
            message: 'Strategy deactivated successfully'
        });

    } catch (error) {
        console.error('Deactivate strategy error:', error);
        res.status(500).json({ error: 'Failed to deactivate strategy' });
    }
});

app.get('/api/strategy/insights', getUserByDevice, async (req, res) => {
    try {
        const user = req.user;

        const analyses = await Analysis.find({ userId: user._id })
            .sort({ date: -1 })
            .limit(50);

        // Analyze patterns
        const allProblems = analyses.map(a => a.problem.toLowerCase());
        const commonThemes = findCommonThemes(allProblems);

        // Find peak analysis times
        const hourCounts = new Array(24).fill(0);
        analyses.forEach(a => {
            const hour = new Date(a.date).getHours();
            hourCounts[hour]++;
        });

        const peakHour = hourCounts.indexOf(Math.max(...hourCounts));
        const peakTimes = [
            `${peakHour}:00`,
            `${(peakHour + 3) % 24}:00`,
            `${(peakHour + 9) % 24}:00`
        ].map(h => `${parseInt(h)} ${parseInt(h) < 12 ? 'AM' : 'PM'}`);

        // Calculate average duration (mock based on problem length)
        const avgLength = analyses.length > 0
            ? analyses.reduce((sum, a) => sum + a.problem.length, 0) / analyses.length
            : 0;
        const avgDuration = Math.round(avgLength / 100) + 5; // Minutes

        // Success stories (analyses with high clarity)
        const successStories = analyses
            .filter(a => a.clarity > 80)
            .slice(0, 3)
            .map(a => ({
                id: a._id,
                problem: a.problem.substring(0, 100) + '...',
                outcome: `Clarity gained: ${a.clarity}%`,
                strategy: 'Progressive Analysis' // Default for now
            }));

        res.json({
            success: true,
            patternDetection: {
                commonThemes,
                peakAnalysisTimes: peakTimes,
                averageAnalysisDuration: `${avgDuration} minutes`,
                mostImprovedCategory: 'Career decisions (+42% clarity)',
                problemComplexity: analyses.length > 0 ?
                    Math.round(analyses.reduce((sum, a) => sum + a.problem.length, 0) / analyses.length / 10) : 0
            },
            successStories: successStories.length > 0 ? successStories : [
                { id: 1, problem: 'Start analyzing to see success stories!', outcome: 'Waiting for your first analysis', strategy: 'N/A' }
            ],
            userPatterns: {
                totalPatternsFound: commonThemes.length,
                analysisFrequency: `${analyses.length} per month`,
                clarityTrend: 'increasing',
                mostActivePeriod: peakTimes[0]
            }
        });

    } catch (error) {
        console.error('Strategy insights error:', error);
        res.status(500).json({ error: 'Failed to load insights' });
    }
});

// Helper function to find common themes in problems
function findCommonThemes(problems) {
    const themes = ['overwhelm', 'stress', 'anxiety', 'decision', 'time', 'work', 'career', 'relationship', 'communication', 'productivity'];
    const foundThemes = [];

    problems.forEach(problem => {
        themes.forEach(theme => {
            if (problem.includes(theme) && !foundThemes.includes(theme)) {
                foundThemes.push(theme);
            }
        });
    });

    return foundThemes.length > 0 ? foundThemes : ['general', 'problem-solving', 'decision-making'];
}
app.get("/api/streak", getUserByDevice, async (req, res) => {
    try {
        console.log("caha;")
        const deviceId = req.deviceId;

        let streak = await Streak.findOne({ deviceId });

        // 🆕 agar streak nahi bani hui
        if (!streak) {
            streak = await Streak.create({
                deviceId,
                current: 0,
                best: 0,
                totalDaysActive: 0,
                history: []
            });
        }
        console.log(streak)
        res.json({
            success: true,
            data: streak
        });

    } catch (err) {
        console.error("🔥 Get streak error:", err);
        res.status(500).json({ error: "Failed to get streak" });
    }
});

// Export user data
app.get('/api/export', getUserByDevice, async (req, res) => {
    try {
        const user = req.user;

        const [analyses, tasks, streak] = await Promise.all([
            Analysis.find({ userId: user._id }).select('-geminiResponse -deviceInfo'),
            Task.find({ userId: user._id }),
            Streak.findOne({ userId: user._id })
        ]);

        const exportData = {
            user: {
                deviceId: user.deviceId,
                createdAt: user.createdAt,
                totalAnalyses: user.totalAnalyses,
                totalTasks: user.totalTasks,
                lastActive: user.lastActive
            },
            streak: streak ? {
                current: streak.current,
                best: streak.best,
                lastDate: streak.lastDate,
                totalDaysActive: streak.totalDaysActive
            } : null,
            analyses: analyses.map(a => ({
                problem: a.problem,
                date: a.date,
                clarity: a.clarity,
                tags: a.tags,
                analysis: a.fullAnalysis
            })),
            tasks: tasks.map(t => ({
                title: t.title,
                description: t.description,
                day: t.day,
                duration: t.duration,
                priority: t.priority,
                completed: t.completed,
                completedAt: t.completedAt,
                createdAt: t.createdAt
            })),
            exportDate: new Date().toISOString(),
            totalRecords: {
                analyses: analyses.length,
                tasks: tasks.length
            }
        };

        res.json({
            success: true,
            data: exportData,
            format: 'json',
            downloadUrl: `/api/download/${user.deviceId}` // In production, generate actual download link
        });

    } catch (error) {
        console.error('Export error:', error);
        res.status(500).json({ error: 'Failed to export data' });
    }
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        mongodb: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
        gemini: process.env.GEMINI_API_KEY ? 'configured' : 'missing'
    });
});

// Device ID endpoint
app.get('/api/device-id', (req, res) => {
    const deviceId = req.headers['x-device-id'] || uuidv4();
    res.json({
        deviceId,
        generated: !req.headers['x-device-id'],
        timestamp: new Date().toISOString()
    });
});
const transformfunction = require('./routes/taskroute')
app.use('/api', transformfunction)
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📊 MongoDB Atlas: ${mongoose.connection.readyState === 1 ? 'Connected' : 'Connecting...'}`);
    console.log(`🔗 API Base: http://localhost:${PORT}/api`);
    console.log(`👤 Device-based tracking: ACTIVE`);
    console.log(`🤖 Gemini AI: ${process.env.GEMINI_API_KEY ? 'READY' : 'NOT CONFIGURED'}`);
});
