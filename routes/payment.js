const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const CryptoJS = require('crypto-js');
const FormData = require('form-data');
const axios = require('axios');

const IPAYMU_VA1 = '1179001088223324'; // Production VA
const IPAYMU_API_KEY1 = '607C3040-4C95-4BCD-B446-88CD555C33BB'; // Production API Key
const IPAYMU_BASE_URL1 = 'https://my.ipaymu.com/api/v2'; // Production URL

function getVAInstructions(channel, vaNumber) {
  const instructions = {
    bca: [
      "Login ke aplikasi BCA mobile atau KlikBCA",
      "Pilih menu 'Transfer' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal yang akan dibayar",
      "Konfirmasi pembayaran dan simpan bukti transfer",
      "Pembayaran akan otomatis dikonfirmasi"
    ],
    mandiri: [
      "Login ke aplikasi Livin' by Mandiri atau internet banking",
      "Pilih menu 'Bayar' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal yang akan dibayar",
      "Konfirmasi pembayaran dan simpan bukti transfer",
      "Pembayaran akan otomatis dikonfirmasi"
    ],
    bni: [
      "Login ke aplikasi BNI Mobile Banking",
      "Pilih menu 'Transfer' > 'Virtual Account Billing'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal yang akan dibayar",
      "Konfirmasi pembayaran dan simpan bukti transfer",
      "Pembayaran akan otomatis dikonfirmasi"
    ],
    bri: [
      "Login ke aplikasi BRImo",
      "Pilih menu 'Pembayaran' > 'BRIVA'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal yang akan dibayar",
      "Konfirmasi pembayaran dan simpan bukti transfer",
      "Pembayaran akan otomatis dikonfirmasi"
    ],
    cimb: [
      "Login ke aplikasi OCTO Mobile CIMB Niaga",
      "Pilih menu 'Transfer' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal yang akan dibayar",
      "Konfirmasi pembayaran dan simpan bukti transfer",
      "Pembayaran akan otomatis dikonfirmasi"
    ],
      bsi: [
      "Buka aplikasi BSI Mobile",
      "Pilih menu 'Bayar' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal sesuai tagihan",
      "Konfirmasi transaksi dan simpan bukti transfer",
      "Pembayaran akan otomatis diverifikasi"
    ],
    btn: [
      "Buka aplikasi BTN Mobile atau Internet Banking",
      "Pilih menu 'Pembayaran' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Periksa detail transaksi dan konfirmasi",
      "Simpan bukti pembayaran"
    ],
    muamalat: [
      "Buka aplikasi Muamalat DIN",
      "Pilih menu 'Bayar Tagihan' > 'Virtual Account'",
      `Masukkan nomor Virtual Account: ${vaNumber}`,
      "Masukkan nominal pembayaran",
      "Konfirmasi transaksi dan simpan bukti pembayaran"
    ]
  };

  return instructions[channel.toLowerCase()] || [
    `Silakan transfer ke Virtual Account: ${vaNumber}`,
    "Gunakan aplikasi mobile banking atau internet banking",
    "Pastikan nominal transfer sesuai dengan tagihan",
    "Simpan bukti transfer",
    "Pembayaran akan diproses dalam waktu 5-10 menit"
  ];
}

function getPaymentInstructions(channel, code) {
  const instructions = {
    alfamart: [
      "Kunjungi gerai Alfamart/Alfamidi/Dan+Dan terdekat",
      `Sampaikan ke kasir bahwa ingin melakukan pembayaran PLASAMAL dengan kode: ${code}`,
      "Bayar sesuai jumlah yang ditampilkan di layar kasir",
      "Simpan bukti pembayaran yang diberikan oleh kasir",
      "Pembayaran akan diverifikasi secara otomatis"
    ],
    alfa: [
      "Kunjungi gerai Alfamart/Alfamidi/Dan+Dan terdekat",
      `Sampaikan ke kasir bahwa ingin melakukan pembayaran PLASAMAL dengan kode: ${code}`,
      "Bayar sesuai jumlah yang ditampilkan di layar kasir",
      "Simpan bukti pembayaran yang diberikan oleh kasir",
      "Pembayaran akan diverifikasi secara otomatis"
    ],
    indomaret: [
      "Kunjungi gerai Indomaret terdekat",
      `Sampaikan ke kasir bahwa ingin melakukan pembayaran LINKITA dengan kode: ${code}`,
      "Bayar sesuai jumlah yang ditampilkan di layar kasir",
      "Simpan bukti pembayaran yang diberikan oleh kasir",
      "Pembayaran akan diverifikasi secara otomatis"
    ]
  };

  return instructions[channel.toLowerCase()] || [
    `Silakan bayar dengan kode: ${code} di gerai yang tersedia`,
    "Simpan bukti pembayaran dari kasir",
    "Pembayaran akan diproses dalam waktu 5-10 menit"
  ];
}

const generateSignatureTomas = (body, method = 'POST') => {
  // Convert body to JSON string
  const bodyString = JSON.stringify(body);
  
  // Create SHA256 hash of body
  const bodyHash = CryptoJS.SHA256(bodyString).toString(CryptoJS.enc.Hex).toLowerCase();
  
  // Create string to sign
  const stringToSign = `${method}:${IPAYMU_VA1}:${bodyHash}:${IPAYMU_API_KEY1}`;
  
  // Create HMAC-SHA256 signature
  const signature = CryptoJS.HmacSHA256(stringToSign, IPAYMU_API_KEY1).toString(CryptoJS.enc.Hex);
  
  return signature;
};

// Virtual Account Payment Endpoint

router.post('/payment/create-va', async (req, res) => {
  try {
    const {
      amount,
      name,
      email,
      phone,
      productName,
      orderId = `INV-${Date.now()}`,
      user_id,
      paymentChannel, // 'bca', 'mandiri', 'bni', 'bri', 'cimb'
      comments // ✅ Tambahan: keterangan dari FE
    } = req.body;

    // Validate required fields
    if (!amount || !name || !phone || !paymentChannel) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields: amount, name, phone, and paymentChannel are required'
      });
    }

    // Validate payment channel
const validChannels = ['bca', 'mandiri', 'bni', 'bri', 'cimb', 'bsi', 'btn', 'muamalat'];

    if (!validChannels.includes(paymentChannel.toLowerCase())) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid payment channel. Supported channels: ${validChannels.join(', ')}`
      });
    }


  

    // Prepare payload for iPaymu
    const payload = {
      account: IPAYMU_VA1,
      name: name,
      email: email || `${phone}@email.com`,
      phone: phone,
      amount: parseFloat(amount),
      paymentMethod: 'va',
      paymentChannel: paymentChannel.toLowerCase(),
      orderNumber: orderId,
      notifyUrl: 'https://berkadigital.biz.id/api/ipaymu-callback-tomas',
      description: `Pembayaran untuk ${productName || 'Top Up Saldo'} via ${paymentChannel.toUpperCase()} Virtual Account`,
      comments: comments || `VA ${paymentChannel.toUpperCase()}: ${orderId} - ${name}`, // ✅ Keterangan
      expired: 24,
      referenceId: orderId
    };

    // Generate signature
    const signature = generateSignatureTomas(payload);
    const timestamp = new Date().toISOString();

    // Make request to iPaymu API
    const response = await axios.post(
      `${IPAYMU_BASE_URL1}/payment/direct`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          'va': IPAYMU_VA1,
          'signature': signature,
          'timestamp': timestamp
        }
      }
    );

    // Check if the request was successful
    if (response.data.Status === 200) {
      // Get VA number from response
      const vaNumber = response.data.Data.PaymentNo || response.data.Data.VaNumber || response.data.Data.PaymentCode;
      
      // Store transaction in database
      const transactionData = {
        transaction_id: response.data.Data.TransactionId,
        amount: amount,
        order_id: orderId,
        product_name: productName || 'Top Up Saldo',
        buyer_name: name,
        buyer_email: email || '',
        buyer_phone: phone,
        type: 'topup',
        user_id: user_id,
        status: 'pending',
        payment_method: 'va',
        payment_channel: paymentChannel,
        va_number: vaNumber,
        expired_at: response.data.Data.Expired || null,
        comments: comments || '' // ✅ Simpan comments di database
      };

      return res.status(200).json({
        status: 'success',
        message: `${paymentChannel.toUpperCase()} Virtual Account created successfully`,
        data: {
          vaData: {
            vaNumber: vaNumber,
            bankName: paymentChannel.toUpperCase(),
            amount: amount,
            fee: response.data.Data.Fee || 0,
            total: response.data.Data.Total || amount,
            expired: response.data.Data.Expired,
            instructions: getVAInstructions(paymentChannel, vaNumber)
          },
          transaction: transactionData
        }
      });
    } else {
      return res.status(400).json({
        status: 'error',
        message: response.data.Message || `Failed to create ${paymentChannel.toUpperCase()} Virtual Account`,
        data: response.data
      });
    }

  } catch (error) {
    console.error('Error in VA payment endpoint:', error);
    
    return res.status(503).json({
      status: 'maintenance',
      message: 'Layanan pembayaran Virtual Account sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.',
      maintenance: true,
      error: 'Service temporarily unavailable'
    });
  }
});

function getVAInstructions(channel, vaNumber) {
  const instructions = {
    bca: [
      'Masuk ke aplikasi BCA Mobile atau KlikBCA',
      'Pilih menu Transfer',
      'Pilih Virtual Account',
      `Masukkan nomor VA: ${vaNumber}`,
      'Periksa detail pembayaran',
      'Konfirmasi transaksi dengan PIN',
      'Simpan bukti pembayaran'
    ],
    mandiri: [
      'Masuk ke aplikasi Livin by Mandiri',
      'Pilih menu Bayar',
      'Pilih Multipayment',
      'Pilih penyedia jasa iPaymu',
      `Masukkan nomor VA: ${vaNumber}`,
      'Periksa detail pembayaran',
      'Konfirmasi transaksi dengan PIN',
      'Simpan bukti pembayaran'
    ],
    bni: [
      'Masuk ke aplikasi BNI Mobile Banking',
      'Pilih menu Transfer',
      'Pilih Virtual Account Billing',
      `Masukkan nomor VA: ${vaNumber}`,
      'Periksa detail pembayaran',
      'Konfirmasi transaksi dengan PIN',
      'Simpan bukti pembayaran'
    ],
    bri: [
      'Masuk ke aplikasi BRImo',
      'Pilih menu Pembayaran',
      'Pilih BRIVA',
      `Masukkan nomor VA: ${vaNumber}`,
      'Periksa detail pembayaran',
      'Konfirmasi transaksi dengan PIN',
      'Simpan bukti pembayaran'
    ],
    cimb: [
      'Masuk ke aplikasi OCTO Mobile CIMB Niaga',
      'Pilih menu Bayar Tagihan',
      'Pilih Virtual Account',
      `Masukkan nomor VA: ${vaNumber}`,
      'Periksa detail pembayaran',
      'Konfirmasi transaksi dengan PIN',
      'Simpan bukti pembayaran'
    ]
  };

  return instructions[channel.toLowerCase()] || [
    'Buka aplikasi mobile banking Anda',
    'Pilih menu Transfer/Pembayaran',
    'Pilih Virtual Account',
    `Masukkan nomor VA: ${vaNumber}`,
    'Ikuti instruksi selanjutnya'
  ];
}

router.post('/payment/create-retail-payment', async (req, res) => {
  try {
    const {
      amount,
      name,
      email,
      phone,
      productName,
      orderId = `INV-${Date.now()}`,
      user_id,
      paymentChannel // 'alfamart', 'indomaret', etc.
    } = req.body;

    // Validate required fields
    if (!amount || !name || !phone || !paymentChannel) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields: amount, name, phone, and paymentChannel are required'
      });
    }

    // Validate payment channel
    const validChannels = ['alfamart', 'indomaret', 'alfa'];
    if (!validChannels.includes(paymentChannel.toLowerCase())) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid payment channel. Supported channels: ${validChannels.join(', ')}`
      });
    }

    // Prepare payload for iPaymu
    const payload = {
      account: IPAYMU_VA1,
      name: name,
      email: email || `${phone}@email.com`,
      phone: phone,
      amount: parseFloat(amount),
      paymentMethod: 'cstore',
      paymentChannel: paymentChannel.toLowerCase(),
      orderNumber: orderId,
      notifyUrl: 'https://berkadigital.biz.id/api/ipaymu-callback-tomas',
      description: `Pembayaran untuk ${productName || 'Top Up Saldo'} via ${paymentChannel}`,
      expired: 24,
      referenceId: orderId
    };

    // Generate signature
    const signature = generateSignatureTomas(payload);
    const timestamp = new Date().toISOString();

    // Make request to iPaymu API
    const response = await axios.post(
      `${IPAYMU_BASE_URL1}/payment/direct`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          'va': IPAYMU_VA1,
          'signature': signature,
          'timestamp': timestamp
        }
      }
    );

    // Check if the request was successful
    if (response.data.Status === 200) {
      // Get payment code from response
      const paymentCode = response.data.Data.PaymentNo || response.data.Data.PaymentCode;
      
      // Store transaction in database
      const transactionData = {
        transaction_id: response.data.Data.TransactionId,
        amount: amount,
        order_id: orderId,
        product_name: productName || 'Top Up Saldo',
        buyer_name: name,
        buyer_email: email || '',
        buyer_phone: phone,
        type: 'topup',
        user_id: user_id,
        status: 'pending',
        payment_method: 'cstore',
        payment_channel: paymentChannel,
        payment_code: paymentCode,
        expired_at: response.data.Data.Expired || null
      };

      return res.status(200).json({
        status: 'success',
        message: `${paymentChannel.toUpperCase()} payment created successfully`,
        data: {
          paymentData: {
            paymentCode: paymentCode,
            amount: amount,
            fee: response.data.Data.Fee || 0,
            total: response.data.Data.Total || amount,
            expired: response.data.Data.Expired,
            instructions: getPaymentInstructions(paymentChannel, paymentCode)
          },
          transaction: transactionData
        }
      });
    } else {
      return res.status(400).json({
        status: 'error',
        message: response.data.Message || `Failed to create ${paymentChannel} payment`,
        data: response.data
      });
    }

  } catch (error) {
    console.error('Error in retail payment endpoint:', error);
    
    return res.status(503).json({
      status: 'maintenance',
      message: 'Layanan pembayaran retail (Alfamart/Indomaret) sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.',
      maintenance: true,
      error: 'Service temporarily unavailable'
    });
  }
});

router.post('/payment/check-status', async (req, res) => {
  try {
    const { transactionId } = req.body;

    if (!transactionId) {
      return res.status(400).json({
        status: 'error',
        message: 'Transaction ID is required'
      });
    }

    const payload = {
      transactionId: transactionId
    };

    const signature = generateSignatureTomas(payload);
    const timestamp = new Date().toISOString();

    const response = await axios.post(
      `${IPAYMU_BASE_URL1}/transaction`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          'va': IPAYMU_VA1,
          'signature': signature,
          'timestamp': timestamp
        }
      }
    );

    if (response.data.Status === 200) {
      return res.status(200).json({
        status: 'success',
        message: 'Payment status retrieved successfully',
        data: {
          paymentStatus: response.data.Data
        }
      });
    } else {
      return res.status(400).json({
        status: 'error',
        message: response.data.Message || 'Failed to retrieve payment status',
        data: response.data
      });
    }
  } catch (error) {
    console.error('Error checking payment status:', error.response);
    
    return res.status(500).json({
      status: 'error',
      message: 'An error occurred while checking the payment status',
      error: error.response ? error.response.data : error.message
    });
  }
});



// Create pending topup transaction
router.post('/topup/pending', async (req, res) => {
  try {
    const {
      user_id,
      order_id,
      transaction_id,
      amount,
      admin_fee,
      total_amount,
      payment_method,
      payment_channel,
      va_number,
      payment_code,
      expired_at
    } = req.body;

    // Validate required fields
    if (!user_id || !order_id || !amount || !payment_method) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields: user_id, order_id, amount, payment_method'
      });
    }

    // Insert pending topup transaction
    const { data, error } = await supabase
      .from('pending_topup_transactions')
      .insert({
        user_id: user_id,
        order_id: order_id,
        transaction_id: transaction_id,
        amount: parseFloat(amount),
        admin_fee: parseFloat(admin_fee || 0),
        total_amount: parseFloat(total_amount),
        payment_method: payment_method,
        payment_channel: payment_channel,
        va_number: va_number,
        payment_code: payment_code,
        expired_at: expired_at,
        status: 'pending',
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) {
      console.error('Error creating pending topup:', error);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to create pending topup transaction',
        error: error.message
      });
    }

    return res.status(201).json({
      status: 'success',
      message: 'Pending topup transaction created successfully',
      data: data
    });

  } catch (error) {
    console.error('Error in pending topup creation:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error',
      error: error.message
    });
  }
});

// Get pending topup transactions for a user
router.get('/topup/pending/:user_id', async (req, res) => {
  try {
    const { user_id } = req.params;

    if (!user_id) {
      return res.status(400).json({
        status: 'error',
        message: 'User ID is required'
      });
    }

    // Get pending transactions for the user (not expired)
    const { data, error } = await supabase
      .from('pending_topup_transactions')
      .select('*')
      .eq('user_id', user_id)
      .eq('status', 'pending')
      .gt('expired_at', new Date().toISOString())
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching pending topups:', error);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to fetch pending topup transactions',
        error: error.message
      });
    }

    return res.status(200).json({
      status: 'success',
      message: 'Pending topup transactions retrieved successfully',
      data: data || []
    });

  } catch (error) {
    console.error('Error in fetching pending topups:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error',
      error: error.message
    });
  }
});

router.post('/payment/create-qris', async (req, res) => {
  try {
    const {
      amount,
      name,
      email,
      phone,
      productName,
      orderId = `INV-${Date.now()}`,
      user_id,
      comments // ✅ Tambahan: keterangan dari FE
    } = req.body;

    if (!amount || !name || !phone) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields: amount, name, and phone are required'
      });
    }

    const payload = {
      account: IPAYMU_VA1,
      name: name,
      email: email || `${phone}@email.com`,
      phone: phone,
      amount: parseFloat(amount),
      paymentMethod: 'qris',
      orderNumber: orderId,
      notifyUrl: 'https://berkadigital.biz.id/api/ipaymu-callback-tomas',
      description: `Pembayaran ${productName || 'Transaksi QRIS'}`,
      comments: comments || `Order: ${orderId} - ${productName || 'QRIS Payment'}`, // ✅ Keterangan
      expired: 24,
      referenceId: orderId
    };

    const signature = generateSignatureTomas(payload);
    const timestamp = new Date().toISOString();

    const response = await axios.post(
      `${IPAYMU_BASE_URL1}/payment/direct`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          'va': IPAYMU_VA1,
          'signature': signature,
          'timestamp': timestamp
        }
      }
    );

    if (response.data.Status === 200) {
      const qrisData = response.data.Data;

      return res.status(200).json({
        status: 'success',
        message: 'QRIS created successfully',
        data: {
          qrisString: qrisData.QrString,
          qrisImage: qrisData.QrImage || qrisData.QrUrl,
          transactionId: qrisData.TransactionId,
          amount: qrisData.Amount,
          total: qrisData.Total,
          expired: qrisData.Expired,
          merchantName: qrisData.MerchantName || 'iPaymu Merchant'
        }
      });
    } else {
      return res.status(400).json({
        status: 'error',
        message: response.data.Message || 'Failed to create QRIS payment',
        data: response.data
      });
    }
  } catch (error) {
    console.error('Error in QRIS endpoint:', error);
    return res.status(503).json({
      status: 'error',
      message: 'Layanan QRIS sedang tidak tersedia',
      error: error.message
    });
  }
});


// Update pending topup transaction status
router.put('/topup/pending/:transaction_id', async (req, res) => {
  try {
    const { transaction_id } = req.params;
    const { status, notes } = req.body;

    if (!transaction_id || !status) {
      return res.status(400).json({
        status: 'error',
        message: 'Transaction ID and status are required'
      });
    }

    const validStatuses = ['pending', 'success', 'failed', 'expired'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid status. Valid statuses: ${validStatuses.join(', ')}`
      });
    }

    const { data, error } = await supabase
      .from('pending_topup_transactions')
      .update({
        status,
        notes,
        updated_at: new Date().toISOString()
      })
      .eq('transaction_id', transaction_id)
      .select()
      .maybeSingle(); // <= ganti ini

    if (error) {
      console.error('Error updating pending topup:', error);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to update pending topup transaction',
        error: error.message
      });
    }

    if (!data) {
      return res.status(404).json({
        status: 'error',
        message: 'Pending topup transaction not found'
      });
    }

    return res.status(200).json({
      status: 'success',
      message: 'Pending topup transaction updated successfully',
      data
    });

  } catch (error) {
    console.error('Error in updating pending topup:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error',
      error: error.message
    });
  }
});


// Delete/expire old pending transactions (cleanup job)
router.delete('/topup/pending/cleanup', async (req, res) => {
  try {
    // Update expired transactions
    const { data, error } = await supabase
      .from('')
      .update({ statupending_topup_transactionss: 'expired' })
      .eq('status', 'pending')
      .lt('expired_at', new Date().toISOString())
      .select();

    if (error) {
      console.error('Error cleaning up expired transactions:', error);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to cleanup expired transactions',
        error: error.message
      });
    }

    return res.status(200).json({
      status: 'success',
      message: `${data?.length || 0} expired transactions cleaned up`,
      data: data
    });

  } catch (error) {
    console.error('Error in cleanup:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error',
      error: error.message
    });
  }
});


module.exports = router;