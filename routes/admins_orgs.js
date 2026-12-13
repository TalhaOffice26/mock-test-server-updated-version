const express = require("express");
const router = express.Router();
const path = require("path");
const User = require("../FrontPage/Backend/models/User");
const TestQuestions = require("../models/testQuestion");
const SpeakingBookings = require("../models/speaking_slots");
const Notifications = require("../models/notification_for_admin");
const passCodes = require("../models/passcodes");
const AddAdmin = require("../models/admin_orgs");
const { loginUser } = require("../controllers/authController");
const adminAuth = require("../middleware/adminAuthMiddleware");
const { default: mongoose } = require("mongoose");
const { calculateBand, calculateOverallBand } = require("../services/ieltsCalculator");
const { evaluateIeltsWriting } = require("../services/aiEvaluationService");

function generateRandomStrings(number) {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()-_=+[]{}|;:,.<>?/";
  const strings = [];

  for (let i = 0; i < number; i++) {
    let str = "";
    for (let j = 0; j < 12; j++) {
      str += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    strings.push(str);
  }

  return strings;
}

router.get("/", (req, res) => {
  if (!req.session || !req.session.admin) {
    return res.redirect("/authority_login");
  }
  res.sendFile(path.join(__dirname, "../public/admin_for_orgs.html"));
});

router.get("/get_data", async (req, res) => {
  if (req.session && req.session.admin) {
    try {
      const adminData = await AddAdmin.findOne({
        admin_name: req.session.admin.admin_name,
      });

      if (!adminData) {
        return res.status(404).json({ error: "Admin not found" });
      }

      return res.json({
        admin_name: adminData.admin_name,
        admin_pass: adminData.admin_password,
        admin_limit: adminData.admin_limit,
      });
    } catch (err) {
      return res.status(500).json({ error: "Server error", message: err.message });
    }
  } else {
    return res.status(401).json({ error: "Unauthorized", redirect: "/authority_login" });
  }
});

router.post("/check_admin", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).send("Missing Fields");
  }

  const newAdmin = await AddAdmin.findOne({
    admin_name: username,
    admin_password: password,
  });

  if (!newAdmin) {
    res.status(500).send("Error finding Admin");
  } else {
    req.session.admin = {
      admin_name: newAdmin.admin_name,
      admin_pass: newAdmin.admin_password,
    };

    res.redirect("/admin_orgs");
  }
});

router.post("/updateAdminLimit", async (req, res) => {
  const { adminName, generateAmount } = req.body;
  const admin = await AddAdmin.findOne({ admin_name: adminName });

  try {
    admin.admin_limit = admin.admin_limit - generateAmount;

    await admin.save();
    res.status(200);
  } catch (err) {
    console.log(err);
  }
});

router.post("/generate_pass", async (req, res) => {
  const { org_name, passcode } = req.body;

  if (!org_name || !passcode) {
    console.error("Missing Info");
    return res.status(400);
  }

  const finalPasscode = `${org_name}-${passcode}`;

  try {
    const newPass = new passCodes({
      organization: org_name,
      pass: finalPasscode,
    });
    await newPass.save();
    res.end();
  } catch (err) {
    console.log(err);
  }
});

router.get("/view_passcodes", async (req, res) => {
  const organization = req.query.organization;

  try {
    const passcodes = await passCodes
      .find({
        organization: organization,
        status: undefined,
      })
      .sort({ _id: -1 });
    return res.json(passcodes);
  } catch (err) {
    return res.status(500).send("Error: " + err.message);
  }
});

router.get("/view_all_passcodes", async (req, res) => {
  const organization = req.query.organization;

  try {
    const passcodes = await passCodes
      .find({ organization: organization })
      .sort({ _id: -1 });
    return res.json(passcodes);
  } catch (err) {
    return res.status(500).send("Error: " + err.message);
  }
});

router.get("/view_assigned_passcodes", async (req, res) => {
  const organization = req.query.organization;

  try {
    const users = await User.find({ organization: organization })
      .sort({ time: -1, createdAt: -1, _id: -1 })
      .lean();
    return res.json(users);
  } catch (err) {
    return res.status(500).send("Error: " + err.message);
  }
});

router.get("/users", async (req, res) => {
  const org_name = req.query.org;

  const users = await User.find({ organization: org_name });

  res.json(users);
});

router.get("/user-updates", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/admin_for_orgs_update.html"));
});

router.post("/assign_candidate", async (req, res) => {
  const { username, passcode, organization, level } = req.body;

  if (!username || !passcode || !organization) {
    res.status(500).send("Incomplete fields");
  } else {
    try {
      const newCandidate = new User({
        username: username,
        passcode: passcode,
        organization: organization,
        level: level,
        time: new Date(),
      });

      await newCandidate.save();

      const pass = await passCodes.findOne({ pass: passcode });

      pass.status = "Assigned";

      await pass.save();
      res.status(200).send("Candidate Assigned Successfully");
    } catch (err) {
      console.log(err);
    }
  }
});

router.get("/view_candidates", async (req, res) => {
  const organization = req.query.organization;
  try {
    const candidates = await User.find({ organization: organization })
      .sort({ updatedAt: -1, time: -1, _id: -1 })
      .lean();

    if (candidates) {
      return res.status(200).json(candidates);
    } else {
      return res.status(500).send("ISSUE IN VIEWING USERS");
    }
  } catch (err) {
    return res.status(500).send("ISSUE IN VIEWING USERS: " + err.message);
  }
});

router.post("/redirect_to_results", async (req, res) => {
  const { passcode } = req.body;

  if (!passcode) {
    res.status(500).send("error or empty field");
  }

  const candidate = await User.findOne({ passcode: passcode });

  if (!candidate) {
    res.status(401).send("No candidate Found");
  } else {
    req.session.candidate = {
      candidate_ID: candidate.username,
      candidate_pass: candidate.passcode,
    };

    res.redirect("/view_results");
  }
});

router.get("/candidate_mock_data", async (req, res) => {
  if (req.session.candidate) {
    const candidateData = await User.findOne({
      passcode: req.session.candidate.candidate_pass,
    }).lean();
    if (!candidateData) {
      res.status(400).send("Error receiving data");
    } else {
      const mockInfo = (candidateData.mockInformation && candidateData.mockInformation[0]) || {};
      const lRaw = (mockInfo.listening && mockInfo.listening.score) || 0;
      const rRaw = (mockInfo.reading && mockInfo.reading.score) || 0;
      const lBand = calculateBand(lRaw, "LIS", "ACADEMIC");
      const rBand = calculateBand(rRaw, "REA", "ACADEMIC");
      const wBand = (mockInfo.writing && mockInfo.writing.band) || 0;
      const sBand = mockInfo.speakingBand || (candidateData.speakingScores && candidateData.speakingScores[0]) || null;
      const { overallBand, cefrLevel } = calculateOverallBand(lBand, rBand, wBand, sBand);

      candidateData.computedBands = {
        listeningBand: lBand,
        readingBand: rBand,
        writingBand: wBand,
        speakingBand: sBand,
        overallBand,
        cefrLevel
      };
      res.json(candidateData);
    }
  }
});

// Classic Admin Panel: Real AI Writing Evaluation Endpoint (Free Gemini AI)
router.post("/ai_evaluate_writing", async (req, res) => {
  try {
    if (!req.session || (!req.session.admin && !req.session.candidate)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const passcode = req.body.passcode || (req.session.candidate && req.session.candidate.candidate_pass);
    if (!passcode) {
      return res.status(400).json({ error: "Candidate passcode is missing." });
    }

    const user = await User.findOne({ passcode });
    if (!user) {
      return res.status(404).json({ error: "Candidate record not found." });
    }

    const mockInfo = (user.mockInformation && user.mockInformation[0]) || {};
    const wInputs = (mockInfo.writing && mockInfo.writing.writingInputs) || {};
    const task1Text = wInputs["part-1"] || "";
    const task2Text = wInputs["part-2"] || "";

    if (!task1Text && !task2Text) {
      return res.status(400).json({ error: "Candidate has not submitted any writing response for this test." });
    }

    const aiResult = await evaluateIeltsWriting({
      task1Text,
      task2Text,
      mockID: mockInfo.mockID || "Academic Mock Exam"
    });

    if (!user.mockInformation) user.mockInformation = [{}];
    if (!user.mockInformation[0].writing) user.mockInformation[0].writing = {};

    user.mockInformation[0].writing.band = aiResult.finalWritingBand;
    user.mockInformation[0].task1Feedback = aiResult.task1.detailed_feedback;
    user.mockInformation[0].task2Feedback = aiResult.task2.detailed_feedback;
    user.mockInformation[0].teacherRecommendation = aiResult.teacherRecommendation;

    const lRaw = (mockInfo.listening && mockInfo.listening.score) || 0;
    const rRaw = (mockInfo.reading && mockInfo.reading.score) || 0;
    const lBand = calculateBand(lRaw, "LIS", "ACADEMIC");
    const rBand = calculateBand(rRaw, "REA", "ACADEMIC");
    const wBand = aiResult.finalWritingBand;
    const sBand = mockInfo.speakingBand || (user.speakingScores && user.speakingScores[0]) || null;
    const { overallBand, cefrLevel } = calculateOverallBand(lBand, rBand, wBand, sBand);

    user.markModified("mockInformation");
    await user.save();

    return res.json({
      success: true,
      listeningBand: lBand,
      readingBand: rBand,
      writingBand: wBand,
      speakingBand: sBand,
      overallBand,
      cefrLevel,
      task1Feedback: aiResult.task1.detailed_feedback,
      task2Feedback: aiResult.task2.detailed_feedback,
      teacherRecommendation: aiResult.teacherRecommendation,
      aiResult
    });
  } catch (err) {
    console.error("Classic Admin AI Evaluation Error:", err);
    return res.status(500).json({ error: err.message });
  }
});

router.get("/notifications", async (req, res) => {
  const organization = req.query.organization;

  const notifs = await Notifications.find({ organization: organization });

  if (!notifs) {
    res.status(400).send("NO notifs found!");
  } else {
    res.json(notifs);
  }
});

router.get("/mock-info", async (req, res) => {
  const mockID = req.query.mockID;
  const testQuestion = await TestQuestions.findOne({ mockNumber: mockID });

  if (!testQuestion) {
    res.status(400).send("NO test question found!");
  } else {
    res.json(testQuestion);
  }
});

module.exports = router;
