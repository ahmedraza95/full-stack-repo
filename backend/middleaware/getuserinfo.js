const { v4: uuidv4 } = require("uuid");
const User = require("../schema/userschema");
const Streak = require("../schema/streak");


const getUserByDevice = async (req, res, next) => {
    try {
        const deviceId = req.headers["x-device-id"];

        if (!deviceId) {
            return res.status(400).json({
                error: "Device ID missing"
            });
        }

        let user = await User.findOne({ deviceId });

        // if (!user) {
        //     user = await User.create({ deviceId });
        //     await Streak.create({ userId: user._id });
        //     console.log("🆕 User created for device:", deviceId);
        // }

        // req.user = user;
        req.deviceId = deviceId;
        // req.streak = await Streak.findOne({ userId: user._id });

        next();
    } catch (err) {
        console.error("getUserByDevice error:", err);
        res.status(500).json({ error: "User init failed" });
    }
};

module.exports = getUserByDevice;


module.exports = getUserByDevice;


module.exports = getUserByDevice;
