const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Configure multer for payment proof uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = 'uploads/payment_proofs/';
    
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, 'proof-' + uniqueSuffix + ext);
  }
});

const upload = multer({ 
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'), false);
    }
  },
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB limit
  }
});

// ================================
// HELPER FUNCTIONS
// ================================

// Generate unique codes
const generateTopupCode = () => {
  const timestamp = Date.now().toString();
  const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
  return `TOP-${timestamp.slice(-6)}${random}`;
};

const generateWithdrawCode = () => {
  const timestamp = Date.now().toString();
  const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
  return `WD-${timestamp.slice(-6)}${random}`;
};

// Validate and normalize user_type
const validateUserType = (userType) => {
  const validUserTypes = ['investor', 'nasabah'];
  if (!validUserTypes.includes(userType)) {
    console.log(`Invalid user_type: ${userType}, defaulting to 'investor'`);
    return 'investor';
  }
  return userType;
};

// Create or get balance record - SIMPLE APPROACH
const ensureBalance = async (userId, userType) => {
  // Validate user_type before proceeding
  const validatedUserType = validateUserType(userType);
  
  try {
    // Always try to get existing balance first
    const { data: existingBalance, error: fetchError } = await supabase
      .from('balance')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .maybeSingle(); // Use maybeSingle to avoid error when not found

    // If found, return it
    if (existingBalance) {
      return { data: existingBalance, error: null };
    }

    // If not found, create new one
    const { data: newBalance, error: createError } = await supabase
      .from('balance')
      .insert({
        user_id: userId,
        user_type: validatedUserType,
        current_balance: 0,
        available_balance: 0,
        held_balance: 0,
        total_topup: 0,
        total_withdraw: 0
      })
      .select()
      .single();

    // If duplicate key error, get the existing record
    if (createError && createError.code === '23505') {
      console.log(`Duplicate key for user ${userId}, getting existing record...`);
      
      const { data: existingAfterDuplicate } = await supabase
        .from('balance')
        .select('*')
        .eq('user_id', userId)
        .eq('user_type', validatedUserType)
        .single();

      return { data: existingAfterDuplicate, error: null };
    }

    if (createError) {
      return { data: null, error: createError };
    }

    return { data: newBalance, error: null };
  } catch (err) {
    console.error('Error in ensureBalance:', err);
    return { data: null, error: err };
  }
};

// Add balance history record
const addBalanceHistory = async (balanceId, transactionType, amount, balanceBefore, balanceAfter, description, referenceId = null, referenceType = null, metadata = null) => {
  const { data, error } = await supabase
    .from('balance_history')
    .insert({
      balance_id: balanceId,
      transaction_type: transactionType,
      amount: amount,
      balance_before: balanceBefore,
      balance_after: balanceAfter,
      description: description,
      reference_id: referenceId,
      reference_type: referenceType,
      metadata: metadata
    });

  return { data, error };
};

// ================================
// BALANCE ROUTES
// ================================

// GET user balance - FIXED
router.get('/balance/:userId/:userType', async (req, res) => {
  try {
    const { userId, userType } = req.params;
    
    // Validate user_type
    const validatedUserType = validateUserType(userType);
    
    if (userType !== validatedUserType) {
      console.log(`Invalid user_type ${userType}, using ${validatedUserType}`);
    }

    const { data: balance, error } = await ensureBalance(userId, validatedUserType);

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      status: 'success',
      data: balance 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET balance history - FIXED
router.get('/balance/:userId/:userType/history', async (req, res) => {
  try {
    const { userId, userType } = req.params;
    const { page = 1, limit = 20, transaction_type } = req.query;

    // Validate user_type
    const validatedUserType = validateUserType(userType);

    // Get balance first
    const { data: balance } = await ensureBalance(userId, validatedUserType);

    // Build query
    let query = supabase
      .from('balance_history')
      .select('*')
      .eq('balance_id', balance.id)
      .order('created_at', { ascending: false });

    // Filter by transaction type if provided
    if (transaction_type) {
      query = query.eq('transaction_type', transaction_type);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    query = query.range(from, to);

    const { data: history, error, count } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data: history,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// PAYMENT METHODS ROUTES
// ================================

// GET all active payment methods
router.get('/payment-methods', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// TOPUP ROUTES
// ================================

// POST create topup request - FIXED
router.post('/topup', async (req, res) => {
  try {
    const { 
      user_id, 
      user_type, 
      amount, 
      payment_method,
      notes 
    } = req.body;

    // Validation
    if (!user_id || !user_type || !amount || !payment_method) {
      return res.status(400).json({ 
        error: 'Required fields: user_id, user_type, amount, payment_method' 
      });
    }

    // Validate user_type
    const validatedUserType = validateUserType(user_type);

    if (amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than 0' });
    }

    // Get payment method details
    const { data: paymentMethodData, error: pmError } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('method_code', payment_method)
      .eq('is_active', true)
      .single();

    if (pmError || !paymentMethodData) {
      return res.status(400).json({ error: 'Invalid payment method' });
    }

    // Check min/max amount
    if (amount < paymentMethodData.min_amount) {
      return res.status(400).json({ 
        error: `Minimum amount is ${paymentMethodData.min_amount}` 
      });
    }

    if (amount > paymentMethodData.max_amount) {
      return res.status(400).json({ 
        error: `Maximum amount is ${paymentMethodData.max_amount}` 
      });
    }

    // Calculate admin fee
    let adminFee = 0;
    if (paymentMethodData.admin_fee_type === 'fixed') {
      adminFee = paymentMethodData.admin_fee_amount;
    } else if (paymentMethodData.admin_fee_type === 'percentage') {
      adminFee = (amount * paymentMethodData.admin_fee_amount) / 100;
    }

    const totalAmount = amount + adminFee;
    const topupCode = generateTopupCode();

    // Set expiration time (24 hours from now)
    const expiredAt = new Date();
    expiredAt.setHours(expiredAt.getHours() + 24);

    // Create topup request
    const { data: topupRequest, error } = await supabase
      .from('topup_requests')
      .insert({
        topup_code: topupCode,
        user_id,
        user_type: validatedUserType,
        amount: parseFloat(amount),
        payment_method,
        bank_name: paymentMethodData.bank_name,
        account_number: paymentMethodData.account_number,
        account_name: paymentMethodData.account_name,
        admin_fee: adminFee,
        total_amount: totalAmount,
        notes,
        expired_at: expiredAt.toISOString()
      })
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Return topup request with payment details
    res.status(201).json({
      status: 'success',
      message: 'Topup request created successfully',
      data: {
        ...topupRequest,
        payment_details: {
          method_name: paymentMethodData.method_name,
          bank_name: paymentMethodData.bank_name,
          account_number: paymentMethodData.account_number,
          account_name: paymentMethodData.account_name,
          instructions: paymentMethodData.instructions
        }
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST upload payment proof
router.post('/topup/:topupId/upload-proof', upload.single('payment_proof'), async (req, res) => {
  try {
    const { topupId } = req.params;

    if (!req.file) {
      return res.status(400).json({ error: 'Payment proof image is required' });
    }

    // Get topup request
    const { data: topupRequest, error: fetchError } = await supabase
      .from('topup_requests')
      .select('*')
      .eq('id', topupId)
      .single();

    if (fetchError || !topupRequest) {
      // Clean up uploaded file
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(404).json({ error: 'Topup request not found' });
    }

    if (topupRequest.status !== 'pending') {
      // Clean up uploaded file
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({ error: 'Cannot upload proof for this topup request' });
    }

    // Check if expired
    if (new Date() > new Date(topupRequest.expired_at)) {
      // Clean up uploaded file
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({ error: 'Topup request has expired' });
    }

    const paymentProofPath = `/uploads/payment_proofs/${req.file.filename}`;

    // Update topup request with payment proof
    const { data: updatedTopup, error: updateError } = await supabase
      .from('topup_requests')
      .update({
        payment_proof: paymentProofPath,
        status: 'verified',
        updated_at: new Date().toISOString()
      })
      .eq('id', topupId)
      .select()
      .single();

    if (updateError) {
      // Clean up uploaded file
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({ error: updateError.message });
    }

    res.json({
      status: 'success',
      message: 'Payment proof uploaded successfully',
      data: updatedTopup
    });
  } catch (error) {
    // Clean up uploaded file
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message });
  }
});

// GET user's topup requests - FIXED
router.get('/topup/:userId/:userType', async (req, res) => {
  try {
    const { userId, userType } = req.params;
    const { status, page = 1, limit = 20 } = req.query;

    // Validate user_type
    const validatedUserType = validateUserType(userType);

    let query = supabase
      .from('topup_requests')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET single topup request
router.get('/topup/detail/:topupId', async (req, res) => {
  try {
    const { topupId } = req.params;

    const { data, error } = await supabase
      .from('topup_requests')
      .select('*')
      .eq('id', topupId)
      .single();

    if (error) {
      return res.status(404).json({ error: 'Topup request not found' });
    }

    res.json({
      status: 'success',
      data
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// ADMIN ROUTES (for topup approval)
// ================================

// GET all topup requests (admin) - FIXED
router.get('/admin/topup', async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;

    let query = supabase
      .from('topup_requests')
      .select('*')
      .in('user_type', ['investor', 'nasabah']) // Filter only valid user types
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    
    const { data, error, count } = await query.range(from, to);

    if (error) {
      console.error('Database error:', error);
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data: data || [],
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count || 0
      }
    });
  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST approve/reject topup (admin) - FIXED
router.post('/admin/topup/:topupId/process', async (req, res) => {
  try {
    const { topupId } = req.params;
    const { action, admin_notes, verified_by } = req.body; // action: 'approve' or 'reject'

    if (!action || !['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Action must be approve or reject' });
    }

    // Get topup request
    const { data: topupRequest, error: fetchError } = await supabase
      .from('topup_requests')
      .select('*')
      .eq('id', topupId)
      .single();

    if (fetchError || !topupRequest) {
      return res.status(404).json({ error: 'Topup request not found' });
    }

    if (topupRequest.status !== 'verified') {
      return res.status(400).json({ error: 'Only verified topup requests can be processed' });
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';

    // Update topup request status
    const { data: updatedTopup, error: updateError } = await supabase
      .from('topup_requests')
      .update({
        status: newStatus,
        admin_notes,
        verified_by,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', topupId)
      .select()
      .single();

    if (updateError) {
      return res.status(400).json({ error: updateError.message });
    }

    // If approved, update user balance
    if (action === 'approve') {
      // Validate user_type before ensuring balance
      const validatedUserType = validateUserType(topupRequest.user_type);
      
      // Get or create balance
      const { data: balance, error: balanceError } = await ensureBalance(
        topupRequest.user_id, 
        validatedUserType
      );

      if (balanceError) {
        return res.status(400).json({ error: 'Failed to get user balance' });
      }

      const newBalance = parseFloat(balance.current_balance) + parseFloat(topupRequest.amount);
      const newTotalTopup = parseFloat(balance.total_topup) + parseFloat(topupRequest.amount);

      // Update balance
      const { error: updateBalanceError } = await supabase
        .from('balance')
        .update({
          current_balance: newBalance,
          available_balance: newBalance - parseFloat(balance.held_balance),
          total_topup: newTotalTopup,
          last_transaction_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', balance.id);

      if (updateBalanceError) {
        return res.status(400).json({ error: updateBalanceError.message });
      }

      // Add balance history
      await addBalanceHistory(
        balance.id,
        'topup',
        parseFloat(topupRequest.amount),
        parseFloat(balance.current_balance),
        newBalance,
        `Topup approved - ${topupRequest.topup_code}`,
        topupRequest.id,
        'topup_request',
        {
          topup_code: topupRequest.topup_code,
          payment_method: topupRequest.payment_method,
          admin_fee: topupRequest.admin_fee,
          verified_by: verified_by
        }
      );
    }

    res.json({
      status: 'success',
      message: `Topup request ${action}d successfully`,
      data: updatedTopup
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// WITHDRAW ROUTES
// ================================

// POST create withdraw request - FIXED
router.post('/withdraw', async (req, res) => {
  try {
    const { 
      user_id, 
      user_type, 
      amount, 
      bank_name,
      account_number,
      account_name,
      notes 
    } = req.body;

    // Validation
    if (!user_id || !user_type || !amount || !bank_name || !account_number || !account_name) {
      return res.status(400).json({ 
        error: 'Required fields: user_id, user_type, amount, bank_name, account_number, account_name' 
      });
    }

    // Validate user_type
    const validatedUserType = validateUserType(user_type);

    if (amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than 0' });
    }

    // Get user balance
    const { data: balance, error: balanceError } = await ensureBalance(user_id, validatedUserType);

    if (balanceError) {
      return res.status(400).json({ error: 'Failed to get user balance' });
    }

    // Check if user has sufficient balance
    if (parseFloat(balance.available_balance) < parseFloat(amount)) {
      return res.status(400).json({ 
        error: 'Insufficient balance',
        available_balance: balance.available_balance
      });
    }

    // Calculate admin fee (you can customize this)
    const adminFee = Math.min(parseFloat(amount) * 0.01, 5000); // 1% with max 5000
    const totalAmount = parseFloat(amount) - adminFee; // Amount user will receive

    const withdrawCode = generateWithdrawCode();

    // Create withdraw request
    const { data: withdrawRequest, error } = await supabase
      .from('withdraw_requests')
      .insert({
        withdraw_code: withdrawCode,
        user_id,
        user_type: validatedUserType,
        amount: parseFloat(amount),
        admin_fee: adminFee,
        total_amount: totalAmount,
        bank_name,
        account_number,
        account_name,
        notes
      })
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Hold the balance (subtract from available balance, add to held balance)
    const newAvailableBalance = parseFloat(balance.available_balance) - parseFloat(amount);
    const newHeldBalance = parseFloat(balance.held_balance) + parseFloat(amount);

    const { error: updateBalanceError } = await supabase
      .from('balance')
      .update({
        available_balance: newAvailableBalance,
        held_balance: newHeldBalance,
        last_transaction_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', balance.id);

    if (updateBalanceError) {
      return res.status(400).json({ error: 'Failed to hold balance' });
    }

    // Add balance history for hold
    await addBalanceHistory(
      balance.id,
      'hold',
      parseFloat(amount),
      parseFloat(balance.available_balance),
      newAvailableBalance,
      `Balance held for withdraw request - ${withdrawCode}`,
      withdrawRequest.id,
      'withdraw_request',
      {
        withdraw_code: withdrawCode,
        bank_name,
        account_number,
        account_name
      }
    );

    res.status(201).json({
      status: 'success',
      message: 'Withdraw request created successfully',
      data: withdrawRequest
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET user's withdraw requests - FIXED
router.get('/withdraw/:userId/:userType', async (req, res) => {
  try {
    const { userId, userType } = req.params;
    const { status, page = 1, limit = 20 } = req.query;

    // Validate user_type
    const validatedUserType = validateUserType(userType);

    let query = supabase
      .from('withdraw_requests')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// ADMIN WITHDRAW ROUTES
// ================================

// GET all withdraw requests (admin) - FIXED
router.get('/admin/withdraw', async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;

    let query = supabase
      .from('withdraw_requests')
      .select('*')
      .in('user_type', ['investor', 'nasabah']) // Filter only valid user types
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    
    const { data, error, count } = await query.range(from, to);

    if (error) {
      console.error('Database error:', error);
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data: data || [],
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count || 0
      }
    });
  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST process withdraw request (admin) - FIXED
router.post('/admin/withdraw/:withdrawId/process', async (req, res) => {
  try {
    const { withdrawId } = req.params;
    const { action, admin_notes, processed_by } = req.body; // action: 'approve', 'reject', 'complete'

    if (!action || !['approve', 'reject', 'complete'].includes(action)) {
      return res.status(400).json({ error: 'Action must be approve, reject, or complete' });
    }

    // Get withdraw request
    const { data: withdrawRequest, error: fetchError } = await supabase
      .from('withdraw_requests')
      .select('*')
      .eq('id', withdrawId)
      .single();

    if (fetchError || !withdrawRequest) {
      return res.status(404).json({ error: 'Withdraw request not found' });
    }

    let newStatus;
    let updateData = {
      admin_notes,
      updated_at: new Date().toISOString()
    };

    if (action === 'approve') {
      if (withdrawRequest.status !== 'pending') {
        return res.status(400).json({ error: 'Only pending withdraw requests can be approved' });
      }
      newStatus = 'approved';
      updateData.processed_by = processed_by;
      updateData.processed_at = new Date().toISOString();
    } else if (action === 'complete') {
      if (withdrawRequest.status !== 'approved') {
        return res.status(400).json({ error: 'Only approved withdraw requests can be completed' });
      }
      newStatus = 'completed';
      updateData.completed_at = new Date().toISOString();
    } else if (action === 'reject') {
      if (!['pending', 'approved'].includes(withdrawRequest.status)) {
        return res.status(400).json({ error: 'Cannot reject this withdraw request' });
      }
      newStatus = 'rejected';
    }

    updateData.status = newStatus;

    // Update withdraw request
    const { data: updatedWithdraw, error: updateError } = await supabase
      .from('withdraw_requests')
      .update(updateData)
      .eq('id', withdrawId)
      .select()
      .single();

    if (updateError) {
      return res.status(400).json({ error: updateError.message });
    }

    // Validate user_type before ensuring balance
    const validatedUserType = validateUserType(withdrawRequest.user_type);

    // Get user balance
    const { data: balance, error: balanceError } = await ensureBalance(
      withdrawRequest.user_id, 
      validatedUserType
    );

    if (balanceError) {
      return res.status(400).json({ error: 'Failed to get user balance' });
    }

    if (action === 'complete') {
      // Complete the withdrawal - actually deduct from balance
      const newCurrentBalance = parseFloat(balance.current_balance) - parseFloat(withdrawRequest.amount);
      const newHeldBalance = parseFloat(balance.held_balance) - parseFloat(withdrawRequest.amount);
      const newTotalWithdraw = parseFloat(balance.total_withdraw) + parseFloat(withdrawRequest.amount);

      const { error: updateBalanceError } = await supabase
        .from('balance')
        .update({
          current_balance: newCurrentBalance,
          held_balance: newHeldBalance,
          total_withdraw: newTotalWithdraw,
          last_transaction_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', balance.id);

      if (updateBalanceError) {
        return res.status(400).json({ error: 'Failed to update balance' });
      }

      // Add balance history for withdraw completion
      await addBalanceHistory(
        balance.id,
        'withdraw',
        parseFloat(withdrawRequest.amount),
        parseFloat(balance.current_balance),
        newCurrentBalance,
        `Withdraw completed - ${withdrawRequest.withdraw_code}`,
        withdrawRequest.id,
        'withdraw_request',
        {
          withdraw_code: withdrawRequest.withdraw_code,
          bank_name: withdrawRequest.bank_name,
          account_number: withdrawRequest.account_number,
          account_name: withdrawRequest.account_name,
          processed_by: processed_by
        }
      );

    } else if (action === 'reject') {
      // Release held balance back to available balance
      const newAvailableBalance = parseFloat(balance.available_balance) + parseFloat(withdrawRequest.amount);
      const newHeldBalance = parseFloat(balance.held_balance) - parseFloat(withdrawRequest.amount);

      const { error: updateBalanceError } = await supabase
        .from('balance')
        .update({
          available_balance: newAvailableBalance,
          held_balance: newHeldBalance,
          last_transaction_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', balance.id);

      if (updateBalanceError) {
        return res.status(400).json({ error: 'Failed to release balance' });
      }

      // Add balance history for release
      await addBalanceHistory(
        balance.id,
        'release',
        parseFloat(withdrawRequest.amount),
        parseFloat(balance.available_balance),
        newAvailableBalance,
        `Balance released - withdraw request rejected ${withdrawRequest.withdraw_code}`,
        withdrawRequest.id,
        'withdraw_request',
        {
          withdraw_code: withdrawRequest.withdraw_code,
          reason: 'rejected'
        }
      );
    }

    res.json({
      status: 'success',
      message: `Withdraw request ${action}d successfully`,
      data: updatedWithdraw
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// UTILITY ROUTES
// ================================

// GET balance summary for dashboard - FIXED
router.get('/summary/:userId/:userType', async (req, res) => {
  try {
    const { userId, userType } = req.params;

    // Validate user_type
    const validatedUserType = validateUserType(userType);

    // Get balance
    const { data: balance } = await ensureBalance(userId, validatedUserType);

    // Get recent transactions (last 10)
    const { data: recentTransactions } = await supabase
      .from('balance_history')
      .select('*')
      .eq('balance_id', balance.id)
      .order('created_at', { ascending: false })
      .limit(10);

    // Get pending topups
    const { data: pendingTopups } = await supabase
      .from('topup_requests')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .in('status', ['pending', 'verified']);

    // Get pending withdraws
    const { data: pendingWithdraws } = await supabase
      .from('withdraw_requests')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .in('status', ['pending', 'approved']);

    res.json({
      status: 'success',
      data: {
        balance,
        recent_transactions: recentTransactions || [],
        pending_topups: pendingTopups || [],
        pending_withdraws: pendingWithdraws || []
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET serve uploaded payment proof images
router.get('/uploads/payment_proofs/:filename', (req, res) => {
  const filename = req.params.filename;
  const filepath = path.join(__dirname, '../uploads/payment_proofs/', filename);
  
  if (fs.existsSync(filepath)) {
    res.sendFile(path.resolve(filepath));
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

// ================================
// MANUAL BALANCE OPERATIONS (ADMIN)
// ================================

// POST manual balance adjustment (admin only) - FIXED
router.post('/admin/balance/adjust', async (req, res) => {
  try {
    const { 
      user_id, 
      user_type, 
      amount, 
      type, // 'add' or 'subtract'
      description,
      admin_id
    } = req.body;

    if (!user_id || !user_type || !amount || !type || !description) {
      return res.status(400).json({ 
        error: 'Required fields: user_id, user_type, amount, type, description' 
      });
    }

    if (!['add', 'subtract'].includes(type)) {
      return res.status(400).json({ error: 'Type must be add or subtract' });
    }

    // Validate user_type
    const validatedUserType = validateUserType(user_type);

    // Get user balance
    const { data: balance, error: balanceError } = await ensureBalance(user_id, validatedUserType);

    if (balanceError) {
      return res.status(400).json({ error: 'Failed to get user balance' });
    }

    const adjustmentAmount = parseFloat(amount);
    let newBalance;

    if (type === 'add') {
      newBalance = parseFloat(balance.current_balance) + adjustmentAmount;
    } else {
      newBalance = parseFloat(balance.current_balance) - adjustmentAmount;
      
      if (newBalance < 0) {
        return res.status(400).json({ error: 'Insufficient balance for subtraction' });
      }
    }

    const newAvailableBalance = newBalance - parseFloat(balance.held_balance);

    // Update balance
    const { error: updateError } = await supabase
      .from('balance')
      .update({
        current_balance: newBalance,
        available_balance: newAvailableBalance,
        last_transaction_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', balance.id);

    if (updateError) {
      return res.status(400).json({ error: updateError.message });
    }

    // Add balance history
    await addBalanceHistory(
      balance.id,
      type === 'add' ? 'topup' : 'withdraw',
      type === 'add' ? adjustmentAmount : -adjustmentAmount,
      parseFloat(balance.current_balance),
      newBalance,
      `Manual ${type} by admin: ${description}`,
      null,
      'manual_adjustment',
      {
        admin_id: admin_id,
        adjustment_type: type
      }
    );

    res.json({
      status: 'success',
      message: `Balance ${type}ed successfully`,
      data: {
        previous_balance: balance.current_balance,
        adjustment_amount: type === 'add' ? adjustmentAmount : -adjustmentAmount,
        new_balance: newBalance
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ================================
// ADDITIONAL UTILITY ROUTES
// ================================

// GET balance statistics for admin dashboard
router.get('/admin/stats', async (req, res) => {
  try {
    // Get total balances
    const { data: balances } = await supabase
      .from('balance')
      .select('current_balance, available_balance, held_balance, total_topup, total_withdraw')
      .in('user_type', ['investor', 'nasabah']);

    // Get pending topups count
    const { count: pendingTopups } = await supabase
      .from('topup_requests')
      .select('*', { count: 'exact', head: true })
      .in('user_type', ['investor', 'nasabah'])
      .eq('status', 'verified');

    // Get pending withdraws count
    const { count: pendingWithdraws } = await supabase
      .from('withdraw_requests')
      .select('*', { count: 'exact', head: true })
      .in('user_type', ['investor', 'nasabah'])
      .eq('status', 'pending');

    // Calculate totals
    const totalCurrentBalance = balances?.reduce((sum, b) => sum + (parseFloat(b.current_balance) || 0), 0) || 0;
    const totalAvailableBalance = balances?.reduce((sum, b) => sum + (parseFloat(b.available_balance) || 0), 0) || 0;
    const totalHeldBalance = balances?.reduce((sum, b) => sum + (parseFloat(b.held_balance) || 0), 0) || 0;
    const totalTopupAmount = balances?.reduce((sum, b) => sum + (parseFloat(b.total_topup) || 0), 0) || 0;
    const totalWithdrawAmount = balances?.reduce((sum, b) => sum + (parseFloat(b.total_withdraw) || 0), 0) || 0;

    res.json({
      status: 'success',
      data: {
        balances: {
          total_current: totalCurrentBalance,
          total_available: totalAvailableBalance,
          total_held: totalHeldBalance,
          total_topup: totalTopupAmount,
          total_withdraw: totalWithdrawAmount
        },
        pending_requests: {
          topups: pendingTopups || 0,
          withdraws: pendingWithdraws || 0
        },
        active_users: balances?.length || 0
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET user balance info (without creating if not exists)
router.get('/balance-info/:userId/:userType', async (req, res) => {
  try {
    const { userId, userType } = req.params;
    
    // Validate user_type
    const validatedUserType = validateUserType(userType);

    const { data: balance, error } = await supabase
      .from('balance')
      .select('*')
      .eq('user_id', userId)
      .eq('user_type', validatedUserType)
      .single();

    if (error && error.code !== 'PGRST116') { // PGRST116 is "not found"
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data: balance || {
        user_id: userId,
        user_type: validatedUserType,
        current_balance: 0,
        available_balance: 0,
        held_balance: 0,
        total_topup: 0,
        total_withdraw: 0,
        exists: false
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;